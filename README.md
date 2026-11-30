# QuietHand 🙋 — 발표용 익명 실시간 질문 보드

발표 중 손을 들고 눈을 맞추며 질문하기 어려운 청중이, 휴대폰으로 **익명 질문**을 바로 보내고
**👍 추천**을 받은 질문부터 **실시간으로 정리**되는 웹 앱입니다. (발표 PR, 동아리 발표, 앱 시연, 사업 발표)

## 기능
- 발표자: 질문 방 만들기 → QR 코드·방 코드 표시, 답변 완료 표시, 부적절한 질문 숨기기
- 청중: QR/코드로 입장(로그인 없음), 익명 질문(300자, 3초 연속 전송 제한), 👍 추천(1인 1회, 재클릭 시 취소)
- 발표 자료 공유: 발표자가 PDF를 올리고 넘기면 청중 화면도 실시간으로 따라감, 청중은 지난 페이지 열람 후 [발표자 따라가기]
- 페이지별 질문: 질문에 보고 있던 페이지(p.N) 자동 첨부, 발표자는 현재 페이지 질문만 보기
- 정렬: 최신순 / 👍 추천순, 답변 완료 질문은 아래로. 순서 변경 애니메이션
- Socket.IO로 모든 접속자 화면에 즉시 반영, 실시간 접속자 수 표시

## 구조
| 파일 | 역할 |
|---|---|
| `server.js` | Express REST API + Socket.IO + SQLite(`node:sqlite`) |
| `public/index.html` | 홈 (방 만들기 / 입장) |
| `public/room.html` | 청중 화면 |
| `public/host.html` | 발표자 화면 (QR, 관리 기능) |
| `public/board.js` | 질문 목록 공통 로직 (정렬, 실시간 수신) |
| `public/slides.js` | PDF.js 발표 자료 뷰어 |
| `storage.js` | 발표 자료 저장소 (S3 / 로컬 디스크) |
| `Dockerfile` | node:24-alpine 이미지 |
| `deploy/` | EC2 사용자 데이터, 재배포 스크립트 |
| `CONTRIBUTING.md` | 이름 짓기·Git·커밋 메시지 규칙 |

## 실행
```bash
npm install
npm test      # API·실시간 테스트
npm start     # http://localhost:3000
```

## AWS 배포
자체 VPC `seongwon-vpc`(10.10.0.0/16)의 퍼블릭 서브넷에 EC2(Amazon Linux 2023)를 띄우고,
사용자 데이터(`deploy/user-data.sh`)가 GitHub 소스 → Docker 빌드 → ECR 푸시 → ECR pull → 80번 포트 실행까지 자동으로 수행합니다.
발표 자료는 비공개 S3 버킷 `quiethand-slides-seongwon`에 저장하며, EC2 역할에는 이 버킷 `rooms/*`의 읽기·쓰기 권한만 부여했습니다.
