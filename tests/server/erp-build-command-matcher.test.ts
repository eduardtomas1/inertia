import { describe, expect, it } from "vitest";

import {
  isErpBuildTask,
  matchErpBuildCommand,
  MAX_INSPECTED_COMMAND_CHARS,
} from "../../src/server/erp/erp-build-command-matcher";

describe("matchErpBuildCommand", () => {
  it.each([
    ["ant update.database", "ant", ["update.database"]],
    ["ant compile.complete.deploy", "ant", ["compile.complete.deploy"]],
    ["ant smartbuild -Dlocal=no", "ant", ["smartbuild"]],
    ["ant -f build.xml export.database", "ant", ["export.database"]],
    ["ant -Dtab=xx compile", "ant", ["compile"]],
    ["ant update.database.force", "ant", ["update.database.force"]],
    ["/opt/apache-ant/bin/ant smartbuild", "ant", ["smartbuild"]],
    ["ant.bat smartbuild", "ant", ["smartbuild"]],
    ["ant.cmd compile.complete", "ant", ["compile.complete"]],
    ["%ANT_HOME%\\bin\\ant.bat update.database", "ant", ["update.database"]],
    ["./gradlew update.database", "gradle", ["update.database"]],
    ["./gradlew smartbuild --info", "gradle", ["smartbuild"]],
    ["./gradlew --offline compile.complete.deploy", "gradle", ["compile.complete.deploy"]],
    ["./gradlew :smartbuild", "gradle", ["smartbuild"]],
    ["./gradlew install -Pforce=true", "gradle", ["install"]],
    ["gradle export.database", "gradle", ["export.database"]],
    ["sh gradlew smartbuild", "gradle", ["smartbuild"]],
    ["bash ./gradlew update.database", "gradle", ["update.database"]],
    ["gradlew.bat smartbuild", "gradle", ["smartbuild"]],
    [".\\gradlew.bat smartbuild", "gradle", ["smartbuild"]],
    ["C:\\etendo\\gradlew.bat compile.complete.deploy", "gradle", ["compile.complete.deploy"]],
    ["\"C:/Program Files/etendo/gradlew.bat\" update.database", "gradle", ["update.database"]],
    ["./gradlew -p /opt/etendo smartbuild", "gradle", ["smartbuild"]],
    ["./gradlew smartbuild -x test", "gradle", ["smartbuild"]],
    ["./gradlew update.database smartbuild", "gradle", ["update.database", "smartbuild"]],
    ["java -cp gradle/wrapper/gradle-wrapper.jar org.gradle.wrapper.GradleWrapperMain smartbuild", "gradle", ["smartbuild"]],
    ["java -cp lib/ant-launcher.jar org.apache.tools.ant.launch.Launcher update.database", "ant", ["update.database"]],
  ])("matches %s", (command, tool, tasks) => {
    expect(matchErpBuildCommand(command)).toEqual({ tool, tasks });
  });

  it.each([
    "cd /opt/etendo && ./gradlew update.database",
    "cd /opt/etendo; ant smartbuild",
    "./gradlew setup || ./gradlew smartbuild",
    "./gradlew smartbuild | tee build.log",
    "./gradlew smartbuild &",
    "(cd /opt/etendo && ant compile.complete.deploy)",
    "{ ant smartbuild; }",
    "echo $(./gradlew smartbuild)",
    "echo \"$(./gradlew smartbuild)\"",
    "echo \"`ant smartbuild`\"",
    "result=`ant update.database`",
    "ANT_OPTS=-Xmx2g ant smartbuild",
    "env ANT_OPTS=-Xmx2g ant smartbuild",
    "env -u JAVA_HOME ./gradlew smartbuild",
    "sudo -u tomcat ant compile.complete.deploy",
    "sudo -E ./gradlew smartbuild",
    "nohup ./gradlew smartbuild > build.log 2>&1",
    "time ant update.database",
    "nice -n 10 ./gradlew smartbuild",
    "timeout 3600 ./gradlew smartbuild",
    "timeout -s KILL 1h ant smartbuild",
    "command ant smartbuild",
    "exec ./gradlew update.database",
    "bash -c './gradlew smartbuild'",
    "bash -lc \"cd /opt/etendo && ./gradlew update.database\"",
    "/bin/zsh -ec 'ant smartbuild'",
    "sh -c \"bash -c 'ant smartbuild'\"",
    "cmd /c gradlew.bat smartbuild",
    "cmd.exe /C \"cd C:\\etendo && gradlew.bat update.database\"",
    "powershell -Command \"& .\\gradlew.bat smartbuild\"",
    "pwsh -c './gradlew update.database'",
    "& .\\gradlew.bat compile.complete.deploy",
    "call gradlew.bat smartbuild",
    "start /wait gradlew.bat smartbuild",
    "./gradlew \\\n  smartbuild",
    "bash <<'EOF'\ncd /opt/etendo\n./gradlew smartbuild\nEOF",
    "cd /opt/etendo\n./gradlew update.database",
    "docker exec -it etendo ./gradlew smartbuild",
    "docker exec etendo sh -c 'cd /opt/etendo && ./gradlew update.database'",
    "xargs -a tasks.txt ant smartbuild",
    "setsid ant smartbuild",
    "eval \"./gradlew smartbuild\"",
    "su tomcat -c 'ant compile.complete.deploy'",
    "ssh erp-host './gradlew update.database'",
    "ssh -i key.pem erp-host \"cd /opt/etendo && ant smartbuild\"",
    "./gradlew smartb",
    "./gradlew update",
    "./gradlew :compile.complete",
    "# build\n./gradlew smartbuild",
  ])("matches through shell structure: %s", (command) => {
    expect(matchErpBuildCommand(command)).not.toBeNull();
  });

  it.each([
    "",
    "ls -la",
    "./gradlew test",
    "./gradlew build",
    "./gradlew tasks --all",
    "./gradlew help --task smartbuild",
    "./gradlew dependencies --configuration compile",
    "./gradlew test -x smartbuild",
    "./gradlew test --exclude-task smartbuild",
    "./gradlew test --exclude-task=smartbuild",
    "ant -projecthelp",
    "ant clean",
    "ant -f build.xml",
    "npm install",
    "pip install requests",
    "make install",
    "mvn compile",
    "tsc --build",
    "grep -rn update.database build.xml",
    "grep -rn \"ant smartbuild\" docs",
    "rg 'gradlew smartbuild' .",
    "echo ant smartbuild",
    "echo './gradlew update.database'",
    "printf '%s\\n' \"./gradlew smartbuild\"",
    "git commit -m \"Run ant update.database; then ant smartbuild\"",
    "git log --grep smartbuild",
    "cat build.gradle | grep smartbuild",
    "cat > README.md <<'EOF'\nRun ./gradlew update.database after pulling.\nEOF",
    "cat <<EOF > notes.txt\nant smartbuild\nEOF\necho done",
    "vim build.xml",
    "less docs/install.md",
    "elephant smartbuild",
    "ant-contrib smartbuild",
    "gradle-profiler smartbuild",
    "./mygradlew smartbuild",
    "bash -c 'echo ant smartbuild'",
    "echo 'echo \"$(ant smartbuild)\"'",
    "# ./gradlew smartbuild",
    "ls # ant update.database",
    "gh pr create --body \"Run ant smartbuild after merging\"",
    "curl -d 'ant smartbuild' https://example.invalid",
    "node -e \"console.log('ant smartbuild')\"",
    "./gradlew wa",
    "./gradlew upd",
    "./gradlew compileJava",
    "./gradlew wrapper",
    "./gradlew publish",
    "./gradlew expandModules",
    "ant -Dsmartbuild=true clean",
    "su - tomcat",
    "ssh erp-host uptime",
    "docker exec etendo ls",
    "Write-Host \"`nant smartbuild`n\"",
  ])("does not match %s", (command) => {
    expect(matchErpBuildCommand(command)).toBeNull();
  });

  it.each([
    // Substitutions inside a word before the task.
    ["ant -Dbasedir=${PWD} update.database", "ant", ["update.database"]],
    ["./gradlew -PdbHost=${HOST} update.database", "gradle", ["update.database"]],
    ["ant -f $(pwd)/build.xml smartbuild", "ant", ["smartbuild"]],
    ["./gradlew -p $(git rev-parse --show-toplevel) smartbuild", "gradle", ["smartbuild"]],
    ["ant -Dx=`pwd` smartbuild", "ant", ["smartbuild"]],
    ["bash -c \"ant -Dx=${HOME} smartbuild\"", "ant", ["smartbuild"]],
    // Shell option groups that take a value, and `--` before the script.
    ["bash -euo pipefail -c './gradlew smartbuild'", "gradle", ["smartbuild"]],
    ["bash -eo pipefail -c 'ant smartbuild'", "ant", ["smartbuild"]],
    ["bash -xeuo pipefail -c 'ant smartbuild'", "ant", ["smartbuild"]],
    ["bash -c -- 'ant smartbuild'", "ant", ["smartbuild"]],
    // Launchers that take the command as one quoted string.
    ["watch -n 60 'ant smartbuild'", "ant", ["smartbuild"]],
    ["flock /tmp/erp.lock -c './gradlew smartbuild'", "gradle", ["smartbuild"]],
    ["script -q -c './gradlew smartbuild' /dev/null", "gradle", ["smartbuild"]],
    ["tmux new -d './gradlew smartbuild'", "gradle", ["smartbuild"]],
    ["Invoke-Expression './gradlew smartbuild'", "gradle", ["smartbuild"]],
    ["iex \"ant smartbuild\"", "ant", ["smartbuild"]],
    ["tmux send-keys -t erp './gradlew smartbuild' Enter", "gradle", ["smartbuild"]],
    ["screen -dm bash -c 'ant smartbuild'", "ant", ["smartbuild"]],
    ["parallel ::: 'ant smartbuild'", "ant", ["smartbuild"]],
    ["ls build.xml | entr -r 'ant smartbuild'", "ant", ["smartbuild"]],
    ["watchexec 'ant smartbuild'", "ant", ["smartbuild"]],
    ["pueue add 'ant smartbuild'", "ant", ["smartbuild"]],
    ["at now <<< 'ant smartbuild'", "ant", ["smartbuild"]],
    ["batch <<< './gradlew update.database'", "gradle", ["update.database"]],
    // Programs that take a command string after -c, --command, --run, --exec or -e.
    ["nix-shell --run 'ant smartbuild'", "ant", ["smartbuild"]],
    ["npx -c 'ant smartbuild'", "ant", ["smartbuild"]],
    ["npm exec -c 'ant smartbuild'", "ant", ["smartbuild"]],
    ["nodemon --exec 'ant smartbuild'", "ant", ["smartbuild"]],
    ["sg erp -c 'ant smartbuild'", "ant", ["smartbuild"]],
    ["xterm -e 'ant smartbuild'", "ant", ["smartbuild"]],
    ["erp-runner --command \"./gradlew smartbuild\"", "gradle", ["smartbuild"]],
    // Substitutions inside a parameter expansion still run.
    ["echo ${X:-$(./gradlew smartbuild)}", "gradle", ["smartbuild"]],
    ["X=${Y:-$(ant smartbuild)} true", "ant", ["smartbuild"]],
    ["echo ${X:-`ant update.database`}", "ant", ["update.database"]],
    ["echo ${X:-${Y:-$(ant smartbuild)}}", "ant", ["smartbuild"]],
    // Scripts piped into a shell.
    ["cat <<'EOF' | bash\n./gradlew smartbuild\nEOF", "gradle", ["smartbuild"]],
    ["cat <<EOF | sh -s\nant update.database\nEOF", "ant", ["update.database"]],
    ["echo './gradlew smartbuild' | bash", "gradle", ["smartbuild"]],
    ["printf '%s\\n' 'ant smartbuild' | sh", "ant", ["smartbuild"]],
    ["echo ant smartbuild | bash -s", "ant", ["smartbuild"]],
    // Openbravo library targets.
    ["ant core.lib", "ant", ["core.lib"]],
    ["ant wad.lib", "ant", ["wad.lib"]],
    ["ant trl.lib", "ant", ["trl.lib"]],
  ] as const)("matches the reviewed form %s", (command, tool, tasks) => {
    expect(matchErpBuildCommand(command)).toEqual({ tool, tasks });
  });

  it.each([
    "git commit -m \"run ant smartbuild\"",
    "git commit -m 'run ./gradlew smartbuild' && git push",
    "echo './gradlew smartbuild' | grep gradlew",
    "echo './gradlew smartbuild' | bash ./other-script.sh",
    "echo './gradlew smartbuild' | bash -c 'cat'",
    "cat <<'EOF' | tee notes.md\n./gradlew smartbuild\nEOF",
    "cat <<'EOF' | bash -c 'cat > out.txt'\n./gradlew smartbuild\nEOF",
    "bash -c 'ant -Dx=${HOME} clean'",
    "ant -Dx=$(echo smartbuild) clean",
    "watch -n 60 'ls -la'",
    "tmux new -d 'echo ant smartbuild'",
    "jira create --summary \"Run ant smartbuild\"",
    "deploy-notes \"Remember: ./gradlew smartbuild runs later\"",
    "./gradlew core",
    "./gradlew wad",
    "echo {a,b}",
    // Quoted operands of programs that do not run them as commands.
    "python3 notify.py \"ant smartbuild finished\"",
    "node scripts/log.js \"./gradlew smartbuild\"",
    "npx some-cli --message 'ant update.database failed'",
    "svn commit -m \"ant smartbuild fix\"",
    "hg commit -m \"ant smartbuild\"",
    "jira issue create --summary \"ant smartbuild fails on CI\"",
    "notify-send \"./gradlew smartbuild\" \"done\"",
    "say \"ant smartbuild done\"",
    "claude -p \"ant smartbuild\"",
    "echo ${X:-$(echo ant smartbuild)}",
    "echo ${X:-done}",
    // -c/-e of text programs and code interpreters is not a shell command.
    "grep -e 'ant smartbuild' build.log",
    "sed -e 's/ant smartbuild/x/' notes.md",
    "perl -e 'print \"ant smartbuild\"'",
    "python3 -c \"print('ant smartbuild')\"",
    "python3 -c \"import os; os.system('ant smartbuild')\"",
    "node -e \"console.log('ant smartbuild')\"",
    "ruby -e 'puts \"ant smartbuild\"'",
    "npx some-cli -m 'ant smartbuild failed'",
    "nix-shell --run 'echo ant smartbuild'",
    "xterm -e 'tail -f ant-smartbuild.log'",
    // Compressed-file and other greps, GNU sed, desktop notifications.
    "zgrep -e 'ant smartbuild' build.log.gz",
    "xzgrep -e 'ant smartbuild' build.log.xz",
    "ugrep -e 'ant smartbuild' logs",
    "pcre2grep -e 'ant smartbuild' build.log",
    "gsed -e 's/ant smartbuild/x/' notes.md",
    "notify-send -e 'ant smartbuild finished'",
    // A coding agent's -c/-e is configuration or a prompt, not a command.
    "codex -c 'model=\"ant smartbuild\"'",
    "claude -c 'ant smartbuild'",
    "codex exec -c 'ant smartbuild'",
    "python3 --exec='ant smartbuild'",
    "amp --exec='ant smartbuild'",
  ])("still does not match %s", (command) => {
    expect(matchErpBuildCommand(command)).toBeNull();
  });

  it.each([
    "npx --call 'ant smartbuild'",
    "nodemon --exec='ant smartbuild'",
    "nix-shell --run=\"./gradlew update.database\"",
    "some-runner --command='ant compile.complete'",
  ])("matches a command-string option with %s", (command) => {
    expect(matchErpBuildCommand(command)).not.toBeNull();
  });

  it("checks the body of a substitution as its own command", () => {
    expect(matchErpBuildCommand("export OUT=$(ant smartbuild)")).not.toBeNull();
    expect(matchErpBuildCommand("ls `./gradlew update.database`")).not.toBeNull();
    expect(matchErpBuildCommand("{ ant smartbuild; }")).not.toBeNull();
    expect(matchErpBuildCommand("(cd /srv && ant smartbuild)")).not.toBeNull();
  });

  it("ignores non-string input from untrusted providers", () => {
    expect(matchErpBuildCommand(undefined)).toBeNull();
    expect(matchErpBuildCommand(null)).toBeNull();
    expect(matchErpBuildCommand(42)).toBeNull();
    expect(matchErpBuildCommand(["ant", "smartbuild"])).toBeNull();
  });

  it("treats oversized commands that name an ERP task and a build tool as matches without parsing them", () => {
    const padding = "x".repeat(MAX_INSPECTED_COMMAND_CHARS);
    expect(matchErpBuildCommand(`${padding} ./gradlew smartbuild`)).toEqual({ tool: "gradle", tasks: [], uninspected: true });
    expect(matchErpBuildCommand(`${padding} ant update.database`)).toEqual({ tool: "ant", tasks: [], uninspected: true });
    expect(matchErpBuildCommand(`${"y".repeat(MAX_INSPECTED_COMMAND_CHARS)} npm install`)).toBeNull();
    // Every ERP task counts, and Gradle's abbreviations of them.
    expect(matchErpBuildCommand(`${padding} ant apply.modules`)).toEqual({ tool: "ant", tasks: [], uninspected: true });
    expect(matchErpBuildCommand(`${padding} ant export.sample.data`)).toEqual({ tool: "ant", tasks: [], uninspected: true });
    expect(matchErpBuildCommand(`${padding} ./gradlew smartb`)).toEqual({ tool: "gradle", tasks: [], uninspected: true });
    expect(matchErpBuildCommand(`${padding} ./gradlew :module:generate.entities`)).toEqual({ tool: "gradle", tasks: [], uninspected: true });
    expect(matchErpBuildCommand(`${padding} ant clean test`)).toBeNull();
  });

  it("bounds nested shell recursion", () => {
    let command = "ant smartbuild";
    for (let depth = 0; depth < 10; depth += 1) command = `sh -c ${JSON.stringify(command)}`;
    expect(() => matchErpBuildCommand(command)).not.toThrow();
    expect(matchErpBuildCommand("sh -c \"sh -c 'ant smartbuild'\"")).not.toBeNull();
  });

  it("refuses an ERP action nested deeper than it inspects instead of allowing it", () => {
    const uninspected = { tool: "ant", tasks: [], uninspected: true };
    let shells = "ant smartbuild";
    for (let depth = 0; depth < 5; depth += 1) shells = `bash -c ${JSON.stringify(shells)}`;
    expect(matchErpBuildCommand(shells)).toEqual(uninspected);
    let ten = "ant smartbuild";
    for (let depth = 0; depth < 10; depth += 1) ten = `sh -c ${JSON.stringify(ten)}`;
    expect(matchErpBuildCommand(ten)).toEqual(uninspected);
    expect(matchErpBuildCommand("eval eval eval eval eval ant smartbuild")).toEqual(uninspected);
    expect(matchErpBuildCommand("eval eval eval eval eval eval ant apply.modules")).toEqual(uninspected);
    expect(matchErpBuildCommand("echo $(echo $(echo $(echo $(echo $(ant smartbuild)))))")).toEqual(uninspected);
    // Deep nesting that names no ERP task stays allowed.
    let clean = "ant clean";
    for (let depth = 0; depth < 6; depth += 1) clean = `bash -c ${JSON.stringify(clean)}`;
    expect(matchErpBuildCommand(clean)).toBeNull();
    expect(matchErpBuildCommand("eval eval eval eval eval eval ls")).toBeNull();
    // Text past the depth limit that names no build tool is not a reason to
    // refuse the rest of an ordinary command.
    expect(matchErpBuildCommand(
      "docker exec app bash -c \"export X=1 && sudo -u app bash -c 'echo $(date) && ./gradlew test'\"",
    )).toBeNull();
    expect(matchErpBuildCommand(
      "docker exec app bash -c \"npm install && sudo -u app bash -c 'echo $(date) && ./gradlew test'\"",
    )).toBeNull();
    expect(matchErpBuildCommand(
      "kubectl exec pod -- bash -c \"cd /srv && su app -c 'bash -c \\\"echo $(hostname)\\\"'\"; ./gradlew test; git apply p.diff",
    )).toBeNull();
  });

  it("checks every word of text too long to inspect", () => {
    const uninspected = { tool: "ant", tasks: [], uninspected: true };
    expect(matchErpBuildCommand(`${"x;".repeat(20_000)}ant war`)).toEqual(uninspected);
    expect(matchErpBuildCommand(`${"x;".repeat(20_000)}ant uninstall.module`)).toEqual(uninspected);
    expect(matchErpBuildCommand(`${"x;".repeat(20_000)}./gradlew smartb`)).toEqual({ tool: "gradle", tasks: [], uninspected: true });
    // A leading name part that names one task is that task to Gradle.
    for (const word of ["deploy", "generate", "activate", "uninstall"]) {
      expect(matchErpBuildCommand(`${"x;".repeat(20_000)}./gradlew ${word}`), word).toEqual({ tool: "gradle", tasks: [], uninspected: true });
    }
    // Ordinary words that only start an ERP task's name are not abbreviations.
    expect(matchErpBuildCommand(`${"export A=1; ".repeat(6_000)}cat build.gradle; git apply p.diff`)).toBeNull();
    const started = performance.now();
    expect(matchErpBuildCommand(`${"word ".repeat(200_000)}ant`)).toBeNull();
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("stops pathological input early and still refuses a buried ERP action", () => {
    const started = performance.now();
    expect(matchErpBuildCommand(`x ${"sh ".repeat(8_000)}`)).toBeNull();
    expect(matchErpBuildCommand(`x ${"ant ".repeat(8_000)}`)).toBeNull();
    expect(matchErpBuildCommand(`${"true; ".repeat(9_000)}./gradlew smartbuild`)).toEqual({ tool: "gradle", tasks: [], uninspected: true });
    expect(matchErpBuildCommand(`${"true; ".repeat(9_000)}echo ant`)).toBeNull();
    expect(matchErpBuildCommand(`echo ${"${$(".repeat(10_000)}`)).toBeNull();
    expect(matchErpBuildCommand(`echo ${"${`}".repeat(10_000)}`)).toBeNull();
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("refuses instead of allowing when substitutions overflow the inspection cap", () => {
    const uninspected = { tool: "ant", tasks: [], uninspected: true };
    expect(matchErpBuildCommand(`echo ${"${X:-$(true)} ".repeat(600)}$(ant smartbuild)`)).toEqual(uninspected);
    expect(matchErpBuildCommand(`echo ${"$(true) ".repeat(600)}$(ant smartbuild)`)).toEqual(uninspected);
    expect(matchErpBuildCommand(`echo "${"$(true) ".repeat(600)}$(ant smartbuild)"`)).toEqual(uninspected);
    expect(matchErpBuildCommand(`echo ${"$(true) ".repeat(600)}$(ant clean)`)).toBeNull();
    expect(matchErpBuildCommand(`echo ${"$(true) ".repeat(100)}$(ant smartbuild)`)).toEqual({ tool: "ant", tasks: ["smartbuild"] });
  });

  it("survives malformed shell text", () => {
    for (const command of ["ant \"smartbuild", "$(ant smartbuild", "echo \"$(ant smartbuild", "`ant smartbuild", "bash -c", "cmd /c", "<<EOF\nant smartbuild"]) {
      expect(() => matchErpBuildCommand(command)).not.toThrow();
    }
    expect(matchErpBuildCommand("$(ant smartbuild")).not.toBeNull();
  });
});

describe("isErpBuildTask", () => {
  it("accepts curated tasks, their extensions and Gradle task paths", () => {
    expect(isErpBuildTask("update.database")).toBe(true);
    expect(isErpBuildTask("UPDATE.DATABASE")).toBe(true);
    expect(isErpBuildTask("export.database.mod")).toBe(true);
    expect(isErpBuildTask(":compile.complete.deploy")).toBe(true);
    expect(isErpBuildTask("update.database.")).toBe(false);
    expect(isErpBuildTask("update")).toBe(false);
    expect(isErpBuildTask("test")).toBe(false);
    expect(isErpBuildTask(":")).toBe(false);
  });
});
