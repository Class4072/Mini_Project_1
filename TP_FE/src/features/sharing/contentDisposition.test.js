import { filenameFromContentDisposition } from "./contentDisposition";

// dev BE(일정 5)에서 실제로 받은 헤더
const REAL_HEADER =
  `attachment; filename="=?UTF-8?Q?=EC=A0=9C=EC=A3=BC_=EB=A7=9E=EC=B6=A4_=EC=97=AC=ED=96=89_3=EC=9D=BC_=EC=BD=94=EC=8A=A4=5F2026-12-06.xlsx?="; ` +
  `filename*=UTF-8''%EC%A0%9C%EC%A3%BC%20%EB%A7%9E%EC%B6%A4%20%EC%97%AC%ED%96%89%203%EC%9D%BC%20%EC%BD%94%EC%8A%A4_2026-12-06.xlsx`;

describe("filenameFromContentDisposition", () => {
  it("filename* 를 먼저 쓴다 (실제 BE 헤더)", () => {
    expect(filenameFromContentDisposition(REAL_HEADER, "x.xlsx")).toBe(
      "제주 맞춤 여행 3일 코스_2026-12-06.xlsx",
    );
  });

  it("filename* 가 없으면 filename 의 RFC 2047 Q 인코딩을 푼다 (_ 는 공백, =5F 는 밑줄)", () => {
    const header =
      'attachment; filename="=?UTF-8?Q?=EC=A0=9C=EC=A3=BC_=EC=97=AC=ED=96=89=5F2026-12-06.pdf?="';
    expect(filenameFromContentDisposition(header, "x.pdf")).toBe("제주 여행_2026-12-06.pdf");
  });

  it("B 인코딩과 따옴표 없는 일반 filename 도 읽는다", () => {
    const b = `attachment; filename="=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode("부산.pdf")))}?="`;
    expect(filenameFromContentDisposition(b, "x")).toBe("부산.pdf");
    expect(filenameFromContentDisposition("attachment; filename=plan.xlsx", "x")).toBe("plan.xlsx");
  });

  it("filename* 가 깨져 있으면 filename 으로 넘어간다", () => {
    const header = `attachment; filename="ok.pdf"; filename*=UTF-8''%E0%A4%A`;
    expect(filenameFromContentDisposition(header, "x.pdf")).toBe("ok.pdf");
  });

  it("둘 다 없거나 헤더가 없으면 기본 이름", () => {
    expect(filenameFromContentDisposition("attachment", "TP-일정.pdf")).toBe("TP-일정.pdf");
    expect(filenameFromContentDisposition(undefined, "TP-일정.xlsx")).toBe("TP-일정.xlsx");
    expect(filenameFromContentDisposition('attachment; filename=""', "d.pdf")).toBe("d.pdf");
  });

  it("경로 구분자는 밑줄로 바꾼다", () => {
    expect(filenameFromContentDisposition(`attachment; filename*=UTF-8''..%2Fa%5Cb.pdf`, "x")).toBe(
      ".._a_b.pdf",
    );
  });
});
