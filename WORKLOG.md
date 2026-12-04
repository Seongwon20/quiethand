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

## 2026-11-30 — 발표 자료 실시간 공유 + 페이지별 질문
- 설계 `docs/superpowers/specs/2026-11-30-slides-sync-design.md`, 계획 `docs/superpowers/plans/2026-11-30-slides-sync.md`
- 발표자가 PDF(최대 30MB·500쪽) 업로드 → ←/→·전체 화면으로 넘기면 청중 화면이 실시간으로 따라감, 청중은 지난 페이지 열람 후 [발표자 따라가기]
- 질문에 보고 있던 페이지(p.N) 자동 첨부, 발표자 "현재 페이지" 필터. 범위 밖 페이지는 질문은 받고 페이지만 비움
- 저장소: 비공개 S3 버킷 `quiethand-slides-seongwon`(서울), EC2 역할 인라인 정책 `QuietHandSlidesS3`(rooms/* Put/Get만). 메타데이터 hop limit 변경 불필요
- 테스트 17개 통과. 최종 리뷰(opus) 지적 4건 수정, 사소한 6건은 보류(아래)
- 배포 중 발견: redeploy.sh가 git pull로 자기 자신이 바뀌어 옛 docker run(환경변수 없음)이 실행됨 → 스크립트 수정(pull 후 재실행)
- 보류한 사소한 문제: S3 권한 오류 시 일반 502 문구 / 30MB 본문을 키 확인 전에 읽음 / Alt+←·버튼 포커스 Space에도 페이지 넘김 / S3에 없는 파일이 404 대신 502 / S3 미설정 시 디스크 저장 위치가 볼륨 밖 / PDF 응답에 Content-Length 없음

## 2026-11-30 — 발표 종료 후 질문 모아보기
- 마지막 장 다음 페이지(쪽수+1)를 "질문 모아보기"로 사용: 발표자가 마지막 장에서 → 또는 [발표 끝내고 질문 보기]
- 발표자: 답변 대기 질문을 추천순으로 크게 표시, 페이지 질문은 [p.N 보기 ›]로 그 페이지 이동(현재 페이지 필터 자동), [질문 목록으로 돌아가기]
- 답변 완료한 질문은 모아보기 목록에서 빠지고 해당 페이지에서는 "답변 완료"로 남음
- 청중: 모아보기 중에는 "발표가 끝났어요" 카드, 이때 보낸 질문은 일반 질문(페이지 없음)
- 테스트 18개 통과, 로컬 브라우저·배포 서버에서 확인

## 2026-12-01 — 시연용 청중 휴대폰 미리보기
- 발표자 화면 왼쪽 [📱 청중 화면 같이 보기] → 오른쪽에 휴대폰 틀 안 실제 청중 화면(iframe /r/코드) 표시, 켜짐 상태 기억
- 미리보기도 실제 접속자라 접속자 수에 1명 포함됨
- 좁은 화면에서 정렬 칩 줄바꿈 정리, 입력창 문구 "익명으로 질문하기"

## 2026-12-03 — 최종 제출물 준비
- 2026-12-01 시연 완료
- 제출물 폴더 `C:\cloud-computing\submission\`: `quiethand_진성원.zip`(git archive, node_modules·DB 제외 31개 항목), `클라우드컴퓨팅_프로젝트_보고서_진성원.pdf`(7쪽, `build_report.py`로 생성), 화면 캡처 `images/`(Playwright `capture_app.py`)
- AWS: 사용자 결정으로 EC2만 종료, 나머지(보안 그룹·ECR·S3·인라인 정책·VPC)는 12/15 이후 정리

## 남은 일
- 시연 리허설 (휴대폰 QR 접속)
- 보고서 + ZIP 제출 (12/15)
- 정리: Docker 과제 리소스는 11/30 정리 완료. 제출 후 quiethand EC2 종료 → 보안그룹 → VPC → ECR 삭제 (pictree 리소스는 건드리지 않음)

## 2026-12-04 — 선봄 AI 박람회 출품용 Vercel 버전 (`vercel` 브랜치)
- 원본(`main`, 학교 제출용)은 그대로 두고 worktree `C:\Users\SAMSUNG\projects\quiethand-vercel`에서 작업
- 배포: https://quiethand-eight.vercel.app (Vercel 프로젝트 `quiethand`, 함수 리전 iad1)
- 실시간: socket.io → 2초 폴링 `GET /api/rooms/:code/state`(방 정보·질문·접속자). `board.js`의 폴러가 같은 이벤트 이름(page·slides:ready 등)을 내보내서 화면 코드는 거의 그대로
- DB: SQLite → Neon Postgres(`quiethand-db`, Free, iad1, Vercel 마켓플레이스). 테스트는 PGlite 메모리 DB
- 발표 자료: 브라우저 → Vercel Blob(`quiethand-slides`, icn1) 직접 업로드(함수 본문 4.5MB 제한 때문), 서버는 주소·쪽수만 저장, `slides.pdf`는 Blob 주소로 302
- 접속자 수: `presence` 테이블, 15초 안에 상태를 받아 간 탭 수
- 넓은 화면(1280px 초과)에서는 청중 휴대폰 미리보기를 기본으로 켬
- 첫 DB 연결이 끊기면 그 인스턴스가 계속 실패하던 문제 → 실패 시 다음 요청에서 다시 준비, 네트워크 오류는 한 번 재시도
- 테스트 19개 통과, 배포본에서 방 만들기·PDF 업로드·페이지 동기화·질문 확인
- 선봄 박람회: 출품 마감 12/14 24:00, 투표 12/15~21(10표 이상), 발표 12/22 → 12/22까지 배포 유지
- 12/04 추가: 좁은 화면에서 쪽수("4 / 13")·"발표자 따라가기" 버튼 줄바꿈 수정(420px 이하는 "따라가기 · p.N"), 휴대폰 미리보기 안 스크롤바 숨김, 발표 제목 예시 "마케팅 동아리 중간 발표"
- 12/04 추가: 새로고침 직후 PDF가 가끔 안 뜨던 문제 → 방 정보에 `slidesUrl`을 넣어 Blob에서 바로 받고, 실패하면 2초 뒤 재시도
- 12/04 추가: [샘플 자료로 체험하기] — PDF 없는 방문자용. Canva AI로 만든 "브랜드랩 겨울 신메뉴 SNS 홍보 중간 발표" 6쪽(가상 동아리, 성과는 '예시 수치' 표기)을 1920px JPEG 페이지로 다시 묶어 13MB → 1.2MB. Blob `samples/brandlab-midterm-v2.pdf`, Vercel 환경변수 SAMPLE_SLIDES_URL·SAMPLE_SLIDES_PAGES(6). 원본 사본은 `docs/sample/`
- 12/04 추가: 처음 온 사람용 사용 안내(`public/coach.js`) — 다음에 누를 곳 하나에 초록 물결(ease-out) + 말풍선, 상태를 보고 자동으로 다음 단계
  - 홈: 발표자 카드 → 방 만들기 / 발표자: 샘플 자료 → 휴대폰에서 질문 → 답변 완료 → 다음 페이지(넘기면 끝, 방마다 `qh-coach-done-코드`)
  - 청중: 질문 보내기 → 👍 / 휴대폰 미리보기 안에서는 발표자가 자료를 연 뒤 "질문 보내기"만 (말풍선 겹침 방지)
  - [안내 끄기]로 끌 수 있음(`qh-coach-off`), 움직임 줄이기 설정이면 물결 대신 고정 테두리
  - 물결이 잘리지 않게 열린 홈 카드와 발표 자료 영역의 overflow를 풀고, 둥근 모서리 자르기는 자료 캔버스에만
