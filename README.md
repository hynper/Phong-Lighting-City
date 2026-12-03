# Phong Lighting City

낮과 밤이 바뀌는 3D 도시에서 퐁 조명 모델·셰이딩 방식을 비교하는 WebGL 프로그램 (컴퓨터 그래픽스와 메타버스).

## 실행
웹 서버가 필요합니다.
```
python -m http.server 8000
```
브라우저에서 http://localhost:8000/city.html 접속 (GitHub Pages 로도 실행 가능).

## 조작
- 드래그: 카메라 회전 / 휠: 확대·축소 / 클릭: 건물 선택
- 키보드 1·2·3: flat / per-vertex / per-fragment
- 패널: 반사 모델, α, 분할 수, 재질 프리셋, 광원 종류, 시간, 속도, 투영 전환

## 파일
- city.html: canvas, UI, shader 코드
- js/city.js: 데이터 생성, 렌더링, 이벤트, picking
- js/mat.js: 행렬·벡터 함수
- docs/: 보고서
