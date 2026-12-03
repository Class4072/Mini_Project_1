import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import Button from "../components/Button/Button";
import Chip from "../components/Chip/Chip";
import DateRangeCalendar from "../components/DateRangeCalendar/DateRangeCalendar";
import SelectableCard from "../components/SelectableCard/SelectableCard";

// eslint-disable-next-line no-undef -- Jest(CommonJS) 에서 제공
const SRC = path.join(__dirname, "..");

function cssFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return cssFiles(full);
    return name.endsWith(".css") ? [full] : [];
  });
}

describe("포커스 테두리 규칙", () => {
  it("global.css: 마우스 포커스(:focus 이지만 :focus-visible 아님)에는 테두리를 그리지 않는다", () => {
    const css = readFileSync(path.join(SRC, "styles", "global.css"), "utf8");
    expect(css).toMatch(/:focus:not\(:focus-visible\) \{\s*outline: none;\s*\}/);
  });

  it("모든 :focus-visible 테두리는 디자인 토큰 색(--color-secondary)을 쓴다", () => {
    const rules = cssFiles(SRC).flatMap((file) => {
      const css = readFileSync(file, "utf8");
      return [...css.matchAll(/([^{}]*:focus-visible[^{]*)\{([^}]*)\}/g)]
        .filter((m) => !m[1].includes(":not(:focus-visible)")) // 마우스 포커스 테두리 제거 규칙
        .map((m) => ({ file: path.relative(SRC, file), body: m[2] }));
    });
    expect(rules.length).toBeGreaterThan(10);
    rules
      .filter(({ body }) => body.includes("outline:"))
      .forEach(({ file, body }) => {
        expect(`${file}: ${body.match(/outline:[^;]*/)[0]}`).toMatch(
          /outline: 2px solid var\(--color-secondary\)$/,
        );
      });
  });

  it("공통 버튼은 마우스로 눌러도 포커스를 옮기지 않고 클릭은 동작한다", () => {
    const onClick = jest.fn();
    render(
      <>
        <Button onClick={onClick}>확인</Button>
        <Chip onClick={onClick}>부산</Chip>
        <SelectableCard onClick={onClick}>친구</SelectableCard>
        <DateRangeCalendar minDate="2026-11-01" onChange={onClick} />
      </>,
    );
    ["확인", "부산", "친구", "2026년 11월 3일 화요일", "다음 달"].forEach((name) => {
      const button = screen.getByRole("button", { name });
      expect(fireEvent.mouseDown(button)).toBe(false);
      fireEvent.click(button);
    });
    expect(onClick).toHaveBeenCalledTimes(4); // "다음 달" 은 달력 내부 동작

    // 키보드 포커스는 그대로 받는다
    const chip = screen.getByRole("button", { name: "부산" });
    chip.focus();
    expect(chip).toHaveFocus();
  });

  it("Button 은 onMouseDown 을 넘기면 그것을 쓴다", () => {
    const onMouseDown = jest.fn();
    render(<Button onMouseDown={onMouseDown}>확인</Button>);
    expect(fireEvent.mouseDown(screen.getByRole("button", { name: "확인" }))).toBe(true);
    expect(onMouseDown).toHaveBeenCalled();
  });
});
