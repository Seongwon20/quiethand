#!/bin/bash
# EC2(Amazon Linux 2023) 첫 부팅 시 실행: GitHub 소스 → Docker 빌드 → ECR 푸시 → ECR에서 받아 실행
set -eux
dnf install -y docker git
systemctl enable --now docker

REGION=ap-northeast-2
REG=448049800468.dkr.ecr.$REGION.amazonaws.com
REPO=$REG/quiethand

git clone https://github.com/Seongwon20/quiethand.git /opt/quiethand
cd /opt/quiethand

# ECR 리포지토리 quiethand는 콘솔에서 미리 생성 (EC2 역할에는 푸시/풀 권한만 있음)
aws ecr get-login-password --region $REGION | docker login --username AWS --password-stdin $REG

docker build -t quiethand .
docker tag quiethand:latest $REPO:latest
docker push $REPO:latest
docker pull $REPO:latest

mkdir -p /opt/quiethand-data
docker run -d --name quiethand --restart always \
  -p 80:3000 -v /opt/quiethand-data:/data \
  -e SLIDES_BUCKET=quiethand-slides-seongwon -e AWS_REGION=ap-northeast-2 \
  $REPO:latest
