import { expect, type Locator } from "@playwright/test";

export async function expectUsageChip(trigger: Locator, figure: string): Promise<void> {
  const chip = await trigger.evaluate((button) => {
    const ring = button.querySelector<HTMLElement>(".usage-context-ring")!;
    const value = ring.querySelector<SVGCircleElement>(".usage-context-ring-value")!;
    const label = button.querySelector<HTMLElement>(".usage-popover-trigger-value")!;
    const bounds = button.getBoundingClientRect();
    const ringBounds = ring.getBoundingClientRect();
    const labelBounds = label.getBoundingClientRect();
    const [drawn, rest] = getComputedStyle(value).strokeDasharray.split(",").map((part) => Number.parseFloat(part));
    return {
      ring: [ringBounds.width, ringBounds.height],
      drawn: Math.round(drawn! * 100 / (drawn! + rest!)),
      figure: label.textContent,
      figureAfterRing: labelBounds.left >= ringBounds.right,
      contained: labelBounds.right <= bounds.right && label.scrollWidth <= label.clientWidth + 1,
      centred: Math.abs((ringBounds.top + ringBounds.bottom) / 2 - (bounds.top + bounds.bottom) / 2) <= 0.5,
      numeric: getComputedStyle(label).fontVariantNumeric,
    };
  });
  expect(chip).toEqual({
    ring: [14, 14],
    drawn: Number.parseInt(figure, 10),
    figure,
    figureAfterRing: true,
    contained: true,
    centred: true,
    numeric: "tabular-nums",
  });
}
