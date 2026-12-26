import { useEffect, useState } from "react";

export function useAttentionVisibilityVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const refreshVisibility = () => setVersion((current) => current + 1);
    document.addEventListener("visibilitychange", refreshVisibility);
    window.addEventListener("focus", refreshVisibility);
    window.addEventListener("blur", refreshVisibility);
    return () => {
      document.removeEventListener("visibilitychange", refreshVisibility);
      window.removeEventListener("focus", refreshVisibility);
      window.removeEventListener("blur", refreshVisibility);
    };
  }, []);
  return version;
}
