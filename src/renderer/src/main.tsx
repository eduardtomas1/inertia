import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "./styles.css";
import { WindowErrorBoundary } from "./components/WindowErrorBoundary";
import { releaseModulePreloadLinks } from "./utils/modulePreloadLinks";

const root = document.getElementById("root");

if (!root) {
  throw new Error("Inertia could not find its application root.");
}
const applicationRoot = root;
document.documentElement.dataset.platform = window.inertia.getPlatform();
releaseModulePreloadLinks(document.head);

async function renderApplication(): Promise<void> {
  const context = await window.inertia.getWindowContext();
  const application = context.role === "detached-chat"
    ? import("./DetachedChatApp").then(({ default: DetachedChatApp }) => (
        <DetachedChatApp initialWindowContext={context} />
      ))
    : import("./App").then(({ default: App }) => <App />);
  createRoot(applicationRoot).render(
    <StrictMode><WindowErrorBoundary>{await application}</WindowErrorBoundary></StrictMode>,
  );
}

void renderApplication().catch((error: unknown) => {
  console.error("Inertia could not initialize its renderer", error);
  applicationRoot.replaceChildren();
  const message = document.createElement("p");
  message.className = "renderer-startup-error";
  message.setAttribute("role", "alert");
  message.textContent = "Inertia could not open this window. Close it and try again.";
  applicationRoot.append(message);
});
