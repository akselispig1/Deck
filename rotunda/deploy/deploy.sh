#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
#  Deploy Rotunda to AWS with nothing but the AWS CLI.
#
#    CloudFront (HTTPS, one URL)
#      ├─ /*      → S3 bucket (static game files, private, via Origin Access Control)
#      └─ /api/*  → Lambda function URL (Node.js 22) → DynamoDB table (on-demand)
#
#  Safe to run again: it creates what is missing and updates the rest.
#  First run takes ~5–10 min (CloudFront); later runs ~1 min.
#
#  Usage:   bash deploy/deploy.sh
#  Options (env vars):
#    AWS_REGION    region for everything except CloudFront (default eu-west-2, London)
#    APP           name prefix for all resources (default rotunda)
#    SIGNUP_CODE   invite code friends need to sign up; set to empty ("") for open sign-up
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

APP=${APP:-rotunda}
REGION=${AWS_REGION:-${AWS_DEFAULT_REGION:-eu-west-2}}
export AWS_REGION=$REGION AWS_DEFAULT_REGION=$REGION AWS_PAGER=""

HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(dirname "$HERE")
BUILD=$ROOT/.build
ENVF=$HERE/.env
mkdir -p "$BUILD"

log() { printf '\033[1m→ %s\033[0m\n' "$*"; }

ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
TABLE=$APP-players
ROLE=$APP-lambda
FN=$APP-api
BUCKET=$APP-web-$ACCOUNT-$REGION
OAC_NAME=$APP-oac
log "Account $ACCOUNT, region $REGION, prefix '$APP'"

# ── Secrets: keep them stable across deploys ───────────────────────────────
# Order of preference: env var > deploy/.env > the live Lambda's settings > new.
had_code=${SIGNUP_CODE+x}
env_code=${SIGNUP_CODE-}
env_secret=${TOKEN_SECRET-}
[ -f "$ENVF" ] && source "$ENVF" || true
if aws lambda get-function --function-name "$FN" >/dev/null 2>&1; then
  live=$(aws lambda get-function-configuration --function-name "$FN" --query 'Environment.Variables' --output json)
  if [ -z "${TOKEN_SECRET-}" ]; then TOKEN_SECRET=$(echo "$live" | python3 -c 'import json,sys; print((json.load(sys.stdin) or {}).get("TOKEN_SECRET",""))'); fi
  if [ -z "${SIGNUP_CODE+x}" ]; then SIGNUP_CODE=$(echo "$live" | python3 -c 'import json,sys; print((json.load(sys.stdin) or {}).get("SIGNUP_CODE",""))'); fi
fi
[ -n "$env_secret" ] && TOKEN_SECRET=$env_secret || true
[ -n "$had_code" ] && SIGNUP_CODE=$env_code || true
TOKEN_SECRET=${TOKEN_SECRET:-$(openssl rand -hex 32)}
SIGNUP_CODE=${SIGNUP_CODE-door-$(openssl rand -hex 2)}
umask 077
printf 'TOKEN_SECRET=%s\nSIGNUP_CODE=%s\n' "$TOKEN_SECRET" "$SIGNUP_CODE" >"$ENVF"
umask 022

# ── DynamoDB ───────────────────────────────────────────────────────────────
if ! aws dynamodb describe-table --table-name "$TABLE" >/dev/null 2>&1; then
  log "Creating DynamoDB table $TABLE"
  aws dynamodb create-table --table-name "$TABLE" \
    --attribute-definitions AttributeName=username,AttributeType=S \
    --key-schema AttributeName=username,KeyType=HASH \
    --billing-mode PAY_PER_REQUEST >/dev/null
  aws dynamodb wait table-exists --table-name "$TABLE"
  # point-in-time recovery: cheap insurance for everyone's saves
  aws dynamodb update-continuous-backups --table-name "$TABLE" \
    --point-in-time-recovery-specification PointInTimeRecoveryEnabled=true >/dev/null || true
fi
TABLE_ARN=$(aws dynamodb describe-table --table-name "$TABLE" --query Table.TableArn --output text)

# ── IAM role for the Lambda ────────────────────────────────────────────────
if ! aws iam get-role --role-name "$ROLE" >/dev/null 2>&1; then
  log "Creating IAM role $ROLE"
  aws iam create-role --role-name "$ROLE" --assume-role-policy-document '{
    "Version": "2012-10-17",
    "Statement": [{ "Effect": "Allow", "Principal": { "Service": "lambda.amazonaws.com" }, "Action": "sts:AssumeRole" }]
  }' >/dev/null
  aws iam attach-role-policy --role-name "$ROLE" \
    --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
  NEW_ROLE=1
fi
aws iam put-role-policy --role-name "$ROLE" --policy-name table-access --policy-document "{
  \"Version\": \"2012-10-17\",
  \"Statement\": [{ \"Effect\": \"Allow\",
    \"Action\": [\"dynamodb:GetItem\", \"dynamodb:PutItem\", \"dynamodb:UpdateItem\", \"dynamodb:Scan\"],
    \"Resource\": \"$TABLE_ARN\" }]
}"
ROLE_ARN=$(aws iam get-role --role-name "$ROLE" --query Role.Arn --output text)
if [ -n "${NEW_ROLE-}" ]; then log "Waiting for the new role to propagate"; sleep ${ROLE_WAIT:-12}; fi

# ── Lambda ─────────────────────────────────────────────────────────────────
log "Packaging API"
rm -f "$BUILD/api.zip"
(cd "$ROOT/server" && zip -q "$BUILD/api.zip" handler.mjs stores.mjs lambda.mjs)
ENV_JSON=$(python3 -c 'import json,sys; print(json.dumps({"Variables": {"TABLE_NAME": sys.argv[1], "TOKEN_SECRET": sys.argv[2], "SIGNUP_CODE": sys.argv[3]}}))' \
  "$TABLE" "$TOKEN_SECRET" "$SIGNUP_CODE")

if aws lambda get-function --function-name "$FN" >/dev/null 2>&1; then
  log "Updating Lambda $FN"
  aws lambda update-function-code --function-name "$FN" --zip-file "fileb://$BUILD/api.zip" >/dev/null
  aws lambda wait function-updated-v2 --function-name "$FN"
  aws lambda update-function-configuration --function-name "$FN" --environment "$ENV_JSON" >/dev/null
  aws lambda wait function-updated-v2 --function-name "$FN"
else
  log "Creating Lambda $FN"
  for i in 1 2 3 4 5 6; do
    if aws lambda create-function --function-name "$FN" \
      --runtime nodejs22.x --architectures arm64 \
      --handler lambda.handler --role "$ROLE_ARN" \
      --memory-size 512 --timeout 10 \
      --environment "$ENV_JSON" \
      --zip-file "fileb://$BUILD/api.zip" >/dev/null 2>"$BUILD/err.txt"; then
      break
    fi
    grep -q "cannot be assumed" "$BUILD/err.txt" || { cat "$BUILD/err.txt"; exit 1; }
    echo "  role not ready yet, retrying ($i)…"
    sleep 8
  done
  aws lambda wait function-active-v2 --function-name "$FN"
fi

if ! aws lambda get-function-url-config --function-name "$FN" >/dev/null 2>&1; then
  log "Creating Lambda function URL"
  aws lambda create-function-url-config --function-name "$FN" --auth-type NONE >/dev/null
  aws lambda add-permission --function-name "$FN" --statement-id public-url \
    --action lambda:InvokeFunctionUrl --principal '*' --function-url-auth-type NONE >/dev/null
  aws lambda add-permission --function-name "$FN" --statement-id public-url-invoke \
    --action lambda:InvokeFunction --principal '*' --invoked-via-function-url >/dev/null
fi
FN_URL=$(aws lambda get-function-url-config --function-name "$FN" --query FunctionUrl --output text)
FN_HOST=$(echo "$FN_URL" | sed -E 's#https://([^/]+)/?#\1#')

# ── S3 bucket (private) ────────────────────────────────────────────────────
if ! aws s3api head-bucket --bucket "$BUCKET" >/dev/null 2>&1; then
  log "Creating S3 bucket $BUCKET"
  if [ "$REGION" = "us-east-1" ]; then
    aws s3api create-bucket --bucket "$BUCKET" >/dev/null
  else
    aws s3api create-bucket --bucket "$BUCKET" --create-bucket-configuration LocationConstraint="$REGION" >/dev/null
  fi
  aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration \
    BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
fi

# ── CloudFront ─────────────────────────────────────────────────────────────
OAC_ID=$(aws cloudfront list-origin-access-controls \
  --query "OriginAccessControlList.Items[?Name=='$OAC_NAME'].Id | [0]" --output text)
if [ "$OAC_ID" = "None" ] || [ -z "$OAC_ID" ]; then
  log "Creating CloudFront origin access control"
  OAC_ID=$(aws cloudfront create-origin-access-control --origin-access-control-config \
    "Name=$OAC_NAME,SigningProtocol=sigv4,SigningBehavior=always,OriginAccessControlOriginType=s3" \
    --query OriginAccessControl.Id --output text)
fi

DIST_ID=$(aws cloudfront list-distributions \
  --query "DistributionList.Items[?Comment=='$APP'].Id | [0]" --output text)

# AWS managed policies
CACHE_OPTIMISED=658327ea-f89d-4fab-a63d-7e88639e58f6
CACHE_DISABLED=4135ea2d-6df8-44a3-9df3-4b5a84be39ad
ORIGIN_ALL_EXCEPT_HOST=b689b0a8-53d0-40ab-baf2-68738e2966ac

if [ "$DIST_ID" = "None" ] || [ -z "$DIST_ID" ]; then
  log "Creating CloudFront distribution (this is the slow bit)"
  cat >"$BUILD/dist.json" <<JSON
{
  "CallerReference": "$APP-$(date +%s)",
  "Comment": "$APP",
  "Enabled": true,
  "PriceClass": "PriceClass_100",
  "HttpVersion": "http2and3",
  "DefaultRootObject": "index.html",
  "Origins": { "Quantity": 2, "Items": [
    { "Id": "web", "DomainName": "$BUCKET.s3.$REGION.amazonaws.com",
      "S3OriginConfig": { "OriginAccessIdentity": "" }, "OriginAccessControlId": "$OAC_ID" },
    { "Id": "api", "DomainName": "$FN_HOST",
      "CustomOriginConfig": { "HTTPPort": 80, "HTTPSPort": 443, "OriginProtocolPolicy": "https-only",
        "OriginSslProtocols": { "Quantity": 1, "Items": ["TLSv1.2"] } } }
  ]},
  "DefaultCacheBehavior": {
    "TargetOriginId": "web",
    "ViewerProtocolPolicy": "redirect-to-https",
    "Compress": true,
    "CachePolicyId": "$CACHE_OPTIMISED",
    "AllowedMethods": { "Quantity": 2, "Items": ["GET", "HEAD"], "CachedMethods": { "Quantity": 2, "Items": ["GET", "HEAD"] } }
  },
  "CacheBehaviors": { "Quantity": 1, "Items": [{
    "PathPattern": "/api/*",
    "TargetOriginId": "api",
    "ViewerProtocolPolicy": "https-only",
    "Compress": true,
    "CachePolicyId": "$CACHE_DISABLED",
    "OriginRequestPolicyId": "$ORIGIN_ALL_EXCEPT_HOST",
    "AllowedMethods": { "Quantity": 7, "Items": ["GET", "HEAD", "OPTIONS", "PUT", "PATCH", "POST", "DELETE"],
      "CachedMethods": { "Quantity": 2, "Items": ["GET", "HEAD"] } }
  }]}
}
JSON
  DIST_ID=$(aws cloudfront create-distribution --distribution-config "file://$BUILD/dist.json" \
    --query Distribution.Id --output text)
  NEW_DIST=1
fi
DIST_ARN=arn:aws:cloudfront::$ACCOUNT:distribution/$DIST_ID
DOMAIN=$(aws cloudfront get-distribution --id "$DIST_ID" --query Distribution.DomainName --output text)

# Only this distribution may read the bucket.
aws s3api put-bucket-policy --bucket "$BUCKET" --policy "{
  \"Version\": \"2012-10-17\",
  \"Statement\": [{ \"Effect\": \"Allow\",
    \"Principal\": { \"Service\": \"cloudfront.amazonaws.com\" },
    \"Action\": \"s3:GetObject\",
    \"Resource\": \"arn:aws:s3:::$BUCKET/*\",
    \"Condition\": { \"StringEquals\": { \"AWS:SourceArn\": \"$DIST_ARN\" } } }]
}"

# ── Upload the game ────────────────────────────────────────────────────────
log "Uploading game files"
aws s3 sync "$ROOT/web" "s3://$BUCKET" --delete --cache-control "no-cache" --only-show-errors

if [ -z "${NEW_DIST-}" ]; then
  log "Clearing the CloudFront cache"
  aws cloudfront create-invalidation --distribution-id "$DIST_ID" --paths "/*" >/dev/null
else
  log "Waiting for CloudFront to finish deploying (5–10 min)…"
  aws cloudfront wait distribution-deployed --id "$DIST_ID"
fi

echo
echo "  Rotunda is live:  https://$DOMAIN"
if [ -n "$SIGNUP_CODE" ]; then echo "  Invite code:      $SIGNUP_CODE"; else echo "  Sign-up is open (no invite code)."; fi
echo "  Secrets saved in rotunda/deploy/.env (git-ignored)."
