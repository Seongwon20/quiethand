#!/bin/bash
# 코드 수정 후 EC2에서 실행: sudo bash /opt/quiethand/deploy/redeploy.sh
set -eux
REGION=ap-northeast-2
REG=448049800468.dkr.ecr.$REGION.amazonaws.com
REPO=$REG/quiethand
cd /opt/quiethand && git pull
aws ecr get-login-password --region $REGION | docker login --username AWS --password-stdin $REG
docker build -t quiethand . && docker tag quiethand:latest $REPO:latest && docker push $REPO:latest
docker pull $REPO:latest
docker rm -f quiethand || true
docker run -d --name quiethand --restart always \n  -p 80:3000 -v /opt/quiethand-data:/data \n  -e SLIDES_BUCKET=quiethand-slides-seongwon -e AWS_REGION=ap-northeast-2 \n  $REPO:latest
