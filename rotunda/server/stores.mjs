// Storage back-ends. Both expose the same four methods.
import fs from 'node:fs';

// ── DynamoDB (production) ───────────────────────────────────────────────────
// One table, partition key `username` (string). A handful of players means a
// Scan for the leaderboard is fine and costs next to nothing.
export async function dynamoStore(tableName) {
  const { DynamoDBClient, GetItemCommand, PutItemCommand, UpdateItemCommand, ScanCommand } = await import(
    '@aws-sdk/client-dynamodb'
  );
  const { marshall, unmarshall } = await import('@aws-sdk/util-dynamodb');
  const db = new DynamoDBClient({});
  return {
    async getUser(username) {
      const r = await db.send(new GetItemCommand({ TableName: tableName, Key: marshall({ username }) }));
      return r.Item ? unmarshall(r.Item) : null;
    },
    async createUser(user) {
      try {
        await db.send(
          new PutItemCommand({
            TableName: tableName,
            Item: marshall(user),
            ConditionExpression: 'attribute_not_exists(username)',
          }),
        );
        return user;
      } catch (e) {
        if (e.name === 'ConditionalCheckFailedException') return null;
        throw e;
      }
    },
    async putSave(username, save, meta) {
      const fields = { save, ...meta };
      const names = {};
      const values = {};
      const sets = Object.keys(fields).map((k, i) => {
        names[`#k${i}`] = k;
        values[`:v${i}`] = fields[k];
        return `#k${i} = :v${i}`;
      });
      await db.send(
        new UpdateItemCommand({
          TableName: tableName,
          Key: marshall({ username }),
          UpdateExpression: 'SET ' + sets.join(', '),
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: marshall(values, { removeUndefinedValues: true }),
          ConditionExpression: 'attribute_exists(username)',
        }),
      );
    },
    async listUsers() {
      const out = [];
      let ExclusiveStartKey;
      do {
        const r = await db.send(
          new ScanCommand({
            TableName: tableName,
            ProjectionExpression: 'display, lifetimePeople, runPeople, rebirths, won, bestRunTime, updatedAt, createdAt',
            ExclusiveStartKey,
          }),
        );
        out.push(...(r.Items || []).map((i) => unmarshall(i)));
        ExclusiveStartKey = r.LastEvaluatedKey;
      } while (ExclusiveStartKey);
      return out;
    },
  };
}

// ── JSON file (localhost) ───────────────────────────────────────────────────
export function fileStore(file) {
  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {}
  const flush = () => fs.writeFileSync(file, JSON.stringify(data, null, 2));
  return {
    async getUser(u) {
      return data[u] ? { ...data[u] } : null;
    },
    async createUser(user) {
      if (data[user.username]) return null;
      data[user.username] = user;
      flush();
      return user;
    },
    async putSave(u, save, meta) {
      if (!data[u]) throw new Error('no such user');
      Object.assign(data[u], { save, ...meta });
      flush();
    },
    async listUsers() {
      return Object.values(data);
    },
  };
}
