# QuietHand 작업 기록 (Cloud Computing 프로젝트)

- 시연: 2026-12-01 (14주차), 최종 제출: 2026-12-15(화) e-class 16주차 — ZIP(node_modules 제외) + 보고서(what, 유용성, 느낀점)
- GitHub: https://github.com/Seongwon20/quiethand (공개)

## 2026-11-30 — 개발 및 EC2 배포
- 앱: Node 24 + Express + Socket.IO + SQLite(node:sqlite), 테스트 8개 통과 (`npm test`)
- VPC `seongwon-vpc` 10.10.0.0/16 (A반), 서브넷 public2-ap-northeast-2b
- EC2 `quiethand-server` i-0b7758b56a0ae6a51, t3.micro, **퍼블릭 IP 54.117.152.229**, 프라이빗 10.10.18.118
- 보안 그룹 `quiethand-sg` (22, 80), IAM 역할 `EC2-ECR-Seongwon`
- ECR `quiethand` (콘솔에서 생성) → 이미지 latest 푸시 후 pull, `docker run -p 80:3000 -v /opt/quiethand-data:/data`
- 문제 해결: 사용자 데이터의 `aws ecr create-repository`가 AccessDenied (PowerUser 정책엔 생성 권한 없음)
  → 콘솔에서 리포지토리 생성 후 Instance Connect로 `sudo bash /opt/quiethand/deploy/redeploy.sh`

## 2026-11-30 — UI 개편 (훈이즈히어 포트폴리오 참고)
- 홈·발표자 화면: 남색(#171f2e) 다크 + 초록(#00d980) 포인트, 영문 소제목 라벨, 01./02. 번호 카드, 초록 캐릭터
- 청중 화면(모바일): 밝은 회백색 테마, 검은 알약 버튼·추천순 칩
- 기능·API 변경 없음, 테스트 8개 통과, EC2 재배포 후 실시간 동작 재확인

## 남은 일
- 시연 리허설 (휴대폰 QR 접속)
- 보고서 + ZIP 제출 (12/15)
- 정리: Docker 과제 리소스는 11/30 정리 완료. 제출 후 quiethand EC2 종료 → 보안그룹 → VPC → ECR 삭제 (pictree 리소스는 건드리지 않음)
