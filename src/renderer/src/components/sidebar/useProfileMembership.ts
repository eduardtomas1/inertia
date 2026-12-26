import { useEffect, useRef, useState } from "react";

import type { ProjectProfile } from "@shared/project-profiles";
import type { ProfileActions } from "./profilePresentation";

interface MembershipIntent {
  included: boolean;
  confirmed: boolean;
}

export interface ProfileMembership {
  includes: (projectId: string) => boolean;
  toggle: (projectId: string) => void;
}

export function useProfileMembership(
  profile: ProjectProfile,
  setProject: ProfileActions["setProject"],
): ProfileMembership {
  const [intents, setIntents] = useState<ReadonlyMap<string, MembershipIntent>>(new Map());
  const saved = useRef(profile.projectIds);
  saved.current = profile.projectIds;

  useEffect(() => {
    setIntents((current) => {
      const pending = new Map([...current].filter(([, intent]) => !intent.confirmed));
      return pending.size === current.size ? current : pending;
    });
  }, [profile]);

  const includes = (projectId: string): boolean => (
    intents.get(projectId)?.included ?? profile.projectIds.includes(projectId)
  );

  const toggle = (projectId: string): void => {
    const intent: MembershipIntent = { included: !includes(projectId), confirmed: false };
    setIntents((current) => new Map(current).set(projectId, intent));
    const settle = (applied: boolean): void => {
      setIntents((current) => {
        if (current.get(projectId) !== intent) return current;
        const next = new Map(current);
        if (applied && saved.current.includes(projectId) !== intent.included) {
          next.set(projectId, { ...intent, confirmed: true });
        } else {
          next.delete(projectId);
        }
        return next;
      });
    };
    setProject(profile.id, projectId, intent.included).then(() => settle(true), () => settle(false));
  };

  return { includes, toggle };
}
