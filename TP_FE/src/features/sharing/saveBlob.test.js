import { saveBlob } from "./saveBlob";

describe("saveBlob", () => {
  it("임시 <a download> 를 눌러 저장하고 object URL 을 해제한다", () => {
    jest.useFakeTimers();
    URL.createObjectURL = jest.fn(() => "blob:mock");
    URL.revokeObjectURL = jest.fn();
    const click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
      expect(this.getAttribute("href")).toBe("blob:mock");
      expect(this.download).toBe("제주.pdf");
      expect(document.body.contains(this)).toBe(true);
    });

    saveBlob(new Blob(["x"]), "제주.pdf");

    expect(click).toHaveBeenCalledTimes(1);
    expect(document.querySelector("a[download]")).toBeNull();
    jest.runAllTimers();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock");
    click.mockRestore();
    jest.useRealTimers();
  });
});
