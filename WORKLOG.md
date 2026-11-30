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

## 2026-11-30 — 포트폴리오 작업물 패턴 반영
- 전체 밝은 테마로 변경 (사용자: 다크가 너무 어두움)
- 홈: 주세박 '서비스 선택' 카드 패턴 → 발표자/청중 역할 카드(태그·해시태그·원형 아이콘, 눌러서 펼침)
- 발표자: 대시보드 요약 타일(질문·총 추천·접속자·답변 완료) + 캘링 응답률 패턴의 답변 진행률·대기 중 추천 1위
- 커밋 규칙: CONTRIBUTING.md (깃모지), 이후 커밋부터 적용

## 2026-11-30 — 숨긴 질문 되돌리기
- API: `GET /api/rooms/:code/hidden`(발표자 키 필요), `POST /api/questions/:id/unhide` → 소켓 `question:restore`
- 발표자 화면 하단 "숨긴 질문 n개" 접이식 섹션 + [다시 보이기], 추천 수 유지
- 테스트 9개 통과, EC2 재배포 후 숨김→목록→복원 확인

## 다음 기능 (구상, 사용자 지시 후 착수)
- 발표 슬라이드 실시간 공유: 발표자가 PDF 업로드 → 발표자 화면에서 넘기면 청중 화면도 같이 넘어감, 청중은 자유 열람 후 [발표자 따라가기]
- 페이지별 질문: 질문에 페이지 자동 첨부(예: p.5), 발표자 화면 "현재 페이지 질문만" 필터
- 저장소: S3 (EC2 역할에 S3 권한 추가 필요)
- 범위: 전체 기능 원함. 착수 시점은 사용자가 다시 지시

## 남은 일
- 시연 리허설 (휴대폰 QR 접속)
- 보고서 + ZIP 제출 (12/15)
- 정리: Docker 과제 리소스는 11/30 정리 완료. 제출 후 quiethand EC2 종료 → 보안그룹 → VPC → ECR 삭제 (pictree 리소스는 건드리지 않음)
