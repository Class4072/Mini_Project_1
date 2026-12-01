# 0012. Ollama 커스텀 모델(travel-llama3) 선택

- 날짜: 2026-11-20
- 상태: 결정
- 관련: PR #8, [0008-AI-일정-API-기준.md](./0008-AI-일정-API-기준.md), `TP_AI/Modelfile`

## 배경

로컬 LLM 서버(맥미니 호스트 Ollama)에서 여행 일정을 생성할 때, 범용 베이스 모델을 그대로 사용하면 다음과 같은 문제가 발생했다.
- 한국어 질문에 영어로 답하거나 존댓말·어조가 일정하지 않음
- 후보 장소 목록(Candidate Places)이 길어질 경우 기본 컨텍스트 길이(`num_ctx` 2048/4096)를 초과해 앞부분 조건이 잘림
- 매 요청마다 동일한 여행 플래너 역할과 한국어 출력 제약을 긴 프롬프트로 반복 전달해야 해 응답 지연이 커짐

## 결정

- 맥미니 호스트 Ollama에 `llama3:latest`(8B) 기반의 커스텀 모델 **`travel-llama3`**를 `TP_AI/Modelfile`로 빌드해 기본 모델(`LLM_MODEL_NAME=travel-llama3`)로 사용한다.
- `Modelfile`에 다음 런타임 파라미터와 시스템 페르소나를 고정한다:
  - `PARAMETER num_ctx 8192`: 후보 장소 12~16곳과 여행 조건·날씨 브리핑을 잘림 없이 수용
  - `PARAMETER repeat_penalty 1.15`, `repeat_last_n 64`: 반복 문구 억제
  - `SYSTEM`: 100% 한국어 출력, 후보 목록 외 장소 생성(환각) 금지, 식사/동선 원칙 내장
- 런타임 API 호출 시에는 `format: "json"`과 `temperature: 0.2`를 추가로 전달해 JSON 파싱 안정성을 확보한다.

## 고려한 대안

- **외부 유료 API(OpenAI / Gemini) 전용 사용**: 품질과 속도는 우수하나 API 비용이 발생하며 로컬 맥미니 환경의 독립 운영 목표와 맞지 않음. (`LLM_PROVIDER` 설정으로 전환 가능하도록 인터페이스만 유지)
- **범용 `llama3:latest` 직접 호출**: 한국어 일관성과 컨텍스트 창(`num_ctx 8192`)을 매 호출마다 제어하기 어렵고 Modelfile로 버전 관리가 되지 않음.

## 결과·남은 일

- 맥미니 호스트 Ollama에서 `travel-llama3` 모델로 부산·전남광주 일정 생성(약 39~56초) 정상 동작을 확인했다.
- 추후 더 가볍거나 한국어 JSON 준수율이 높은 모델(예: `qwen2.5:7b` 등)로 교체할 때는 `Modelfile`의 `FROM`과 환경변수 `LLM_MODEL_NAME`만 바꾸면 코드 수정 없이 전환 가능하다.
