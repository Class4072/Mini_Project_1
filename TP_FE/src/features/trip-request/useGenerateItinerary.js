import { useCallback, useEffect, useRef, useState } from "react";
import { generateItinerary } from "./tripRequestApi";

export const GENERATE_ERROR_MESSAGES = {
  timeout: "일정 만들기가 오래 걸려 멈췄어요. 잠시 후 다시 시도해주세요.",
  default: "일정을 만들지 못했어요. 잠시 후 다시 시도해주세요.",
};

function toErrorMessage(error) {
  // axios 타임아웃: 기본은 ECONNABORTED, transitional.clarifyTimeoutError 설정 시 ETIMEDOUT
  const isTimeout = error?.code === "ECONNABORTED" || error?.code === "ETIMEDOUT";
  return isTimeout ? GENERATE_ERROR_MESSAGES.timeout : GENERATE_ERROR_MESSAGES.default;
}

// status: 'idle' | 'submitting' | 'error'
// submit(requestBody) → 성공 시 itineraryId(onSuccess 도 호출), 실패·중복 호출·취소 시 null
// cancel() → 진행 중인 요청을 끊고 오류 없이 idle 로 돌아간다.
// 화면을 떠나면(unmount) 요청을 끊는다. 취소·unmount 뒤에 늦게 온 응답·오류는 무시한다(onSuccess 도 부르지 않음).
// 요청만 끊을 뿐 서버의 생성 작업은 멈추지 않는다.
export function useGenerateItinerary({ onSuccess } = {}) {
  const [status, setStatus] = useState("idle");
  const [errorMessage, setErrorMessage] = useState(null);
  // 진행 중인 요청의 AbortController. 같은 틱의 연속 클릭은 state 로 막을 수 없어 ref 로 막는다.
  const controllerRef = useRef(null);

  useEffect(
    () => () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
    },
    [],
  );

  const submit = useCallback(
    async (requestBody) => {
      if (controllerRef.current) return null;
      const controller = new AbortController();
      controllerRef.current = controller;
      setStatus("submitting");
      setErrorMessage(null);

      let itineraryId;
      try {
        ({ itineraryId } = await generateItinerary(requestBody, { signal: controller.signal }));
      } catch (error) {
        if (controller.signal.aborted) return null;
        setStatus("error");
        setErrorMessage(toErrorMessage(error));
        return null;
      } finally {
        if (controllerRef.current === controller) controllerRef.current = null;
      }

      if (controller.signal.aborted) return null;
      setStatus("idle");
      onSuccess?.(itineraryId);
      return itineraryId;
    },
    [onSuccess],
  );

  const cancel = useCallback(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    controllerRef.current = null;
    controller.abort();
    setStatus("idle");
    setErrorMessage(null);
  }, []);

  return { status, errorMessage, submit, cancel };
}
