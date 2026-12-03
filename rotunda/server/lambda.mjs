// AWS Lambda entry point (Node.js 22 runtime; the AWS SDK is built in).
import { makeHandler } from './handler.mjs';
import { dynamoStore } from './stores.mjs';

const store = await dynamoStore(process.env.TABLE_NAME);
export const handler = makeHandler(store);
