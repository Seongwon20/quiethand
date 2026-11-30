#!/bin/bash
# 코드 수정 후 EC2에서 실행: sudo bash /opt/quiethand/deploy/redeploy.sh
# 중괄호로 감싸 스크립트 전체를 먼저 읽고 실행한다 (git pull로 이 파일이 바뀌어도 안전)
{
set -eux
REGION=ap-northeast-2
REG=448049800468.dkr.ecr.$REGION.amazonaws.com
REPO=$REG/quiethand

# 최신 코드를 받은 뒤, 바뀌었을 수 있는 새 스크립트로 다시 실행
if [ "${1:-}" != "--pulled" ]; then
  cd /opt/quiethand && git pull
  exec bash /opt/quiethand/deploy/redeploy.sh --pulled
fi

cd /opt/quiethand
aws ecr get-login-password --region $REGION | docker login --username AWS --password-stdin $REG
docker build -t quiethand . && docker tag quiethand:latest $REPO:latest && docker push $REPO:latest
docker pull $REPO:latest
docker rm -f quiethand || true
docker run -d --name quiethand --restart always \
  -p 80:3000 -v /opt/quiethand-data:/data \
  -e SLIDES_BUCKET=quiethand-slides-seongwon -e AWS_REGION=ap-northeast-2 \
  $REPO:latest
exit
}
