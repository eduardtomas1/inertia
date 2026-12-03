import {
  CloudCog,
  Plug,
  Star,
  type LucideIcon,
} from "lucide-react";
import type { CSSProperties, JSX, KeyboardEvent as ReactKeyboardEvent } from "react";

import { ProviderBrandIcon } from "./ProviderBrandIcon";
import { TooltipButton } from "./TooltipButton";
import type { ProviderId } from "../../../shared/contracts";
import {
  isModelSourceRailActivationKey,
  type ModelSourceFilter,
  type ModelSourceRailItem,
} from "../utils/modelSourceRail";
import { navigateMenuItems } from "../utils/menuKeyboard";

export interface ModelSourceRailProps {
  items: readonly ModelSourceRailItem[];
  selectedId: string | null;
  onFilterChange: (
    filter: ModelSourceFilter,
    item: ModelSourceRailItem,
  ) => void;
  resultsId?: string;
}

export type ModelSourceRailGlyph =
  | { kind: "provider"; providerId: ProviderId }
  | { kind: "icon"; Icon: LucideIcon };

export function modelSourceRailItemGlyph(
  item: ModelSourceRailItem,
): ModelSourceRailGlyph {
  if (item.filter.kind === "favorites") return { kind: "icon", Icon: Star };
  if (item.filter.kind === "provider") {
    return { kind: "provider", providerId: item.filter.providerId };
  }
  return {
    kind: "icon",
    Icon: item.filter.kind === "custom" ? CloudCog : Plug,
  };
}

export function modelSourceRailItemAccessibleLabel(
  item: ModelSourceRailItem,
): string {
  const countLabel = `${item.routeCount} ${item.routeCount === 1 ? "model" : "models"}`;
  if (item.filter.kind === "custom") {
    return `${item.label}, custom backend via ${item.detail?.replace(/^Custom · /u, "") ?? "unknown harness"}, ${countLabel}, profile ${item.filter.backendProfileId}`;
  }
  return `${item.label}, ${countLabel}`;
}

export function activateModelSourceRailItem(
  item: ModelSourceRailItem,
  callbacks: Pick<ModelSourceRailProps, "onFilterChange">,
): boolean {
  callbacks.onFilterChange(item.filter, item);
  return true;
}

export function ModelSourceRail({
  items,
  selectedId,
  onFilterChange,
  resultsId,
}: ModelSourceRailProps): JSX.Element {
  const selectedIndex = items.findIndex((item) => item.id === selectedId);
  const activate = (item: ModelSourceRailItem): void => {
    activateModelSourceRailItem(item, { onFilterChange });
  };

  const handleNavigation = (
    event: ReactKeyboardEvent<HTMLDivElement>,
  ): void => navigateMenuItems(
    event,
    "[data-model-source-rail-item]",
  );

  return (
    <nav className="model-source-rail" aria-label="Model sources">
      <div
        className="model-source-rail-toolbar"
        role="toolbar"
        aria-label="Model sources filters"
        aria-orientation="vertical"
        onKeyDown={handleNavigation}
      >
        {items.map((item, index) => {
          const selected = item.id === selectedId;
          const glyph = modelSourceRailItemGlyph(item);
          const accessibleLabel = modelSourceRailItemAccessibleLabel(item);
          return (
            <TooltipButton
              key={item.id}
              type="button"
              className={`model-source-rail-item${selected ? " is-selected" : ""}`}
              data-model-source-rail-item={item.id}
              aria-label={accessibleLabel}
              aria-pressed={selected}
              aria-controls={resultsId}
              tabIndex={selectedIndex >= 0
                ? (selected ? 0 : -1)
                : (index === 0 ? 0 : -1)}
              tooltip={accessibleLabel}
              describeTooltip={false}
              onClick={() => activate(item)}
              onKeyDown={(event) => {
                if (!isModelSourceRailActivationKey(event.nativeEvent)) return;
                event.preventDefault();
                activate(item);
              }}
            >
              <span className="model-source-rail-glyph">
                {glyph.kind === "provider"
                  ? (
                      <ProviderBrandIcon
                        providerId={glyph.providerId}
                        size={16}
                        decorative
                      />
                    )
                  : <glyph.Icon size={14} aria-hidden="true" />}
              </span>
            </TooltipButton>
          );
        })}
        {selectedIndex >= 0 && (
          <span
            className="model-source-rail-mark"
            aria-hidden="true"
            style={{ "--model-source-rail-index": selectedIndex } as CSSProperties}
          />
        )}
      </div>
    </nav>
  );
}

export default ModelSourceRail;
