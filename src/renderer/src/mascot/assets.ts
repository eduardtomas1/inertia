import type { MascotCharacter, MascotPhase } from "../../../shared/mascot";
import type { MascotSpriteFiles, MascotSpriteState } from "../../../shared/mascot-sprites";

export type MascotPose = MascotSpriteState | "question" | "approval" | "issue";
type Model = Exclude<MascotCharacter, "classic" | "custom">;

export function modelImage(character: Model, pose: MascotPose | "lift", animated = false): string {
  const loop = animated && pose !== "idle" && pose !== "issue" && pose !== "lift";
  return `./mascot/${character}/${pose}${loop ? "-loop" : ""}.webp`;
}

export function spritePose(pose: MascotPose): MascotSpriteState {
  if (pose === "question" || pose === "approval") return "thinking";
  return pose === "issue" ? "idle" : pose;
}

/** Read Vite-resolved URLs from inert HTML; inactive animations never load. */
export function readMascotAssets(root: HTMLElement): Record<MascotSpriteState, MascotSpriteFiles> {
  const template = root.querySelector<HTMLTemplateElement>("#mascot-artwork")!;
  const assets = {} as Record<MascotSpriteState, MascotSpriteFiles>;
  for (const picture of template.content.querySelectorAll("picture")) {
    assets[picture.dataset.artwork as MascotSpriteState] = {
      animation: picture.querySelector("source")!.getAttribute("srcset")!,
      poster: picture.querySelector("img")!.getAttribute("src")!,
    };
  }
  return assets;
}

export function mascotArtwork(phase: MascotPhase): MascotPose {
  if (phase === "completed") return "idea";
  if (phase === "failed" || phase === "interrupted") return "issue";
  if (phase === "waiting-for-input") return "question";
  if (phase === "waiting-for-approval") return "approval";
  if (phase === "queued" || phase === "starting" || phase === "retrying") return "thinking";
  if (phase === "running" || phase === "delegated" || phase === "cancelling") return "working";
  return "idle";
}
