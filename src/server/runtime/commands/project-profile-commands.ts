import type { RuntimeStore } from "../../database";
import {
  defineRuntimeCommandHandler,
  type RuntimeCommandHandler,
} from "./command-router";

interface ProjectProfileCommandDependencies {
  store: Pick<RuntimeStore, "projectProfiles">;
}

export function createProjectProfileCommandHandler(
  dependencies: ProjectProfileCommandDependencies,
): RuntimeCommandHandler {
  return defineRuntimeCommandHandler([
    "project-profile.create",
    "project-profile.update",
    "project-profile.delete",
    "project-profile.reorder",
  ], async (_socket, command) => {
    const profiles = dependencies.store.projectProfiles;
    switch (command.type) {
      case "project-profile.create": {
        const { profileId, ...draft } = command.payload;
        profiles.create(profileId, draft);
        return "mutation";
      }
      case "project-profile.update": {
        const { profileId, ...update } = command.payload;
        profiles.update(profileId, update);
        return "mutation";
      }
      case "project-profile.delete":
        profiles.delete(command.payload.profileId);
        return "mutation";
      case "project-profile.reorder":
        profiles.reorder(command.payload.profileIds);
        return "mutation";
      default:
        return "not-handled";
    }
  });
}
