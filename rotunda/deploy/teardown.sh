#!/usr/bin/env bash
# Delete everything deploy.sh created. THIS DELETES ALL PLAYERS' SAVES.
#   bash deploy/teardown.sh          (asks for confirmation)
set -euo pipefail
APP=${APP:-rotunda}
REGION=${AWS_REGION:-${AWS_DEFAULT_REGION:-eu-west-2}}
export AWS_REGION=$REGION AWS_DEFAULT_REGION=$REGION AWS_PAGER=""
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
BUCKET=$APP-web-$ACCOUNT-$REGION

read -r -p "Delete Rotunda ($APP, $REGION) and every save? Type 'delete': " ok
[ "$ok" = "delete" ] || { echo "Cancelled."; exit 1; }

DIST_ID=$(aws cloudfront list-distributions --query "DistributionList.Items[?Comment=='$APP'].Id | [0]" --output text)
if [ "$DIST_ID" != "None" ] && [ -n "$DIST_ID" ]; then
  echo "Disabling CloudFront (takes several minutes)…"
  aws cloudfront get-distribution-config --id "$DIST_ID" >/tmp/$APP-dist.json
  ETAG=$(python3 -c 'import json; print(json.load(open("/tmp/'$APP'-dist.json"))["ETag"])')
  python3 -c 'import json; d=json.load(open("/tmp/'$APP'-dist.json"))["DistributionConfig"]; d["Enabled"]=False; json.dump(d, open("/tmp/'$APP'-cfg.json","w"))'
  aws cloudfront update-distribution --id "$DIST_ID" --if-match "$ETAG" --distribution-config file:///tmp/$APP-cfg.json >/dev/null
  aws cloudfront wait distribution-deployed --id "$DIST_ID"
  ETAG=$(aws cloudfront get-distribution --id "$DIST_ID" --query ETag --output text)
  aws cloudfront delete-distribution --id "$DIST_ID" --if-match "$ETAG"
fi
OAC_ID=$(aws cloudfront list-origin-access-controls --query "OriginAccessControlList.Items[?Name=='$APP-oac'].Id | [0]" --output text)
if [ "$OAC_ID" != "None" ] && [ -n "$OAC_ID" ]; then
  ETAG=$(aws cloudfront get-origin-access-control --id "$OAC_ID" --query ETag --output text)
  aws cloudfront delete-origin-access-control --id "$OAC_ID" --if-match "$ETAG"
fi
aws s3 rb "s3://$BUCKET" --force 2>/dev/null || true
aws lambda delete-function --function-name "$APP-api" 2>/dev/null || true
aws iam delete-role-policy --role-name "$APP-lambda" --policy-name table-access 2>/dev/null || true
aws iam detach-role-policy --role-name "$APP-lambda" --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole 2>/dev/null || true
aws iam delete-role --role-name "$APP-lambda" 2>/dev/null || true
aws dynamodb delete-table --table-name "$APP-players" >/dev/null 2>&1 || true
echo "Done."
