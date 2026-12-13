package dev.skynet.runner.provider.codex;

import static org.assertj.core.api.Assertions.assertThat;

import dev.skynet.protocol.runner.AgentLimits;
import dev.skynet.protocol.runner.ChatTurn;
import dev.skynet.protocol.runner.ResumeFrom;
import dev.skynet.protocol.runner.StartAgent;
import dev.skynet.runner.memory.MemoryBridge;
import dev.skynet.runner.provider.ModelPrices;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class CodexProviderTest {

  @TempDir Path dir;

  private final CodexProvider provider =
      new CodexProvider("codex", List.of("EXTRA"), ModelPrices.defaults());

  @Test
  void aStartRunsExecJsonInTheWorktreeSandbox() throws Exception {
    List<String> command = provider.command(start(null, "dontAsk", null, null), dir.resolve("a"));

    assertThat(command)
        .containsExactly(
            "codex", "exec", "--json", "--sandbox", "workspace-write", "--", "-arregla add");
  }

  @Test
  void resumeAndForkContinueTheThread() throws Exception {
    ResumeFrom resume = new ResumeFrom("thread-1", false, "/w/a", "skynet/a");
    ResumeFrom fork = new ResumeFrom("thread-1", true, "/w/b", "skynet/b");

    assertThat(provider.command(start(null, null, resume, null), dir.resolve("a")))
        .containsSubsequence("exec", "--json", "resume", "thread-1", "--", "-arregla add");
    assertThat(provider.command(start(null, null, fork, null), dir.resolve("a")))
        .containsSubsequence("exec", "--json", "fork", "thread-1", "--", "-arregla add");
  }

  @Test
  void theModelAndAStrictSchemaGoInTheCommand() throws Exception {
    String schema =
        """
        {"type":"object","properties":{"verdict":{"type":"string"},
         "issues":{"type":"array","items":{"type":"object","properties":{"line":{"type":"integer"}}}}}}
        """;
    List<String> command =
        provider.command(start("gpt-5.5", null, null, schema), dir.resolve("logs/a"));

    Path file = dir.resolve("logs/a.schema.json");
    assertThat(command)
        .containsSubsequence("--model", "gpt-5.5", "--output-schema", file.toString());
    JsonNode written = JsonMapper.builder().build().readTree(Files.readString(file));
    assertThat(written.path("additionalProperties").asBoolean(true)).isFalse();
    assertThat(written.path("required"))
        .extracting(JsonNode::asString)
        .containsExactly("verdict", "issues");
    JsonNode item = written.path("properties").path("issues").path("items");
    assertThat(item.path("additionalProperties").asBoolean(true)).isFalse();
    assertThat(item.path("required")).extracting(JsonNode::asString).containsExactly("line");
  }

  @Test
  void aForkKeepsTheModelAndTheSchemaOfTheAgent() throws Exception {
    ResumeFrom fork = new ResumeFrom("thread-1", true, "/w/b", "skynet/b");
    String schema = "{\"type\":\"object\",\"properties\":{\"fixed\":{\"type\":\"boolean\"}}}";

    List<String> command =
        provider.command(start("gpt-5.5", "acceptEdits", fork, schema), dir.resolve("f"));

    assertThat(command)
        .containsSubsequence(
            "--model",
            "gpt-5.5",
            "--output-schema",
            dir.resolve("f.schema.json").toString(),
            "fork",
            "thread-1");
    assertThat(dir.resolve("f.schema.json")).content().contains("\"required\":[\"fixed\"]");
  }

  @Test
  void thePermissionModeChoosesTheSandbox() {
    assertThat(CodexProvider.sandbox("plan")).containsExactly("--sandbox", "read-only");
    assertThat(CodexProvider.sandbox("bypassPermissions"))
        .containsExactly("--dangerously-bypass-approvals-and-sandbox");
    assertThat(CodexProvider.sandbox("acceptEdits"))
        .containsExactly("--sandbox", "workspace-write");
    assertThat(CodexProvider.sandbox(null)).containsExactly("--sandbox", "workspace-write");
  }

  @Test
  void theAgentInheritsOnlyTheBasicCodexAndAllowedVariables() {
    Map<String, String> env =
        provider.environment(
            Map.of(
                "PATH", "/bin",
                "OPENAI_API_KEY", "sk",
                "CODEX_HOME", "/c",
                "ANTHROPIC_API_KEY", "no",
                "EXTRA", "si",
                "OTRA", "no"),
            null);

    assertThat(env).containsOnlyKeys("PATH", "OPENAI_API_KEY", "CODEX_HOME", "EXTRA");
  }

  @Test
  void withMemoryTheMcpServerGoesInConfigOverridesRightAfterExec() throws Exception {
    MemoryBridge memory =
        new MemoryBridge(List.of("/jdk/bin/java", "-cp", "/r/lib/\"x\"", "memory-mcp"));

    List<String> command =
        provider.command(start(null, null, null, null), dir.resolve("a"), memory);

    assertThat(command.subList(0, 9))
        .containsExactly(
            "codex",
            "exec",
            "--json",
            "-c",
            "mcp_servers.skynet_memoria.command=\"/jdk/bin/java\"",
            "-c",
            "mcp_servers.skynet_memoria.args=[\"-cp\", \"/r/lib/\\\"x\\\"\", \"memory-mcp\"]",
            "-c",
            "mcp_servers.skynet_memoria.default_tools_approval_mode=\"approve\"");
    assertThat(command.subList(command.size() - 2, command.size()))
        .containsExactly("--", "-arregla add");
    assertThat(provider.command(start(null, null, null, null), dir.resolve("b"), null))
        .doesNotContain("-c");
  }

  @Test
  void aChatTurnIsReadOnlyWithoutShellOutsideGitAndOnlyWithTheSkynetMcp() throws Exception {
    MemoryBridge skynet =
        new MemoryBridge("skynet", List.of("/r/bin/skynet-runner", "skynet-mcp", "--url", "u"));
    StartAgent first =
        StartAgent.chatTurn(
            new ChatTurn(UUID.randomUUID()),
            "codex",
            UUID.randomUUID(),
            "hola",
            List.of("mcp__skynet"),
            null,
            AgentLimits.none(),
            null);
    StartAgent next =
        StartAgent.chatTurn(
            new ChatTurn(UUID.randomUUID()),
            "codex",
            UUID.randomUUID(),
            "-y ahora",
            List.of("mcp__skynet"),
            "gpt-x",
            AgentLimits.none(),
            new ResumeFrom("thread-9", false, ChatTurn.WORKSPACE, ChatTurn.WORKSPACE));

    List<String> command = provider.command(first, dir.resolve("a"), skynet);
    assertThat(command)
        .containsSubsequence(
            "exec",
            "--json",
            "-c",
            "mcp_servers.skynet.command=\"/r/bin/skynet-runner\"",
            "--sandbox",
            "read-only",
            "--skip-git-repo-check",
            "-c",
            "features.shell_tool=false",
            "--",
            "hola")
        .doesNotContain("--model", "workspace-write");
    assertThat(provider.command(next, dir.resolve("b"), skynet))
        .containsSubsequence(
            "read-only", "--model", "gpt-x", "resume", "thread-9", "--", "-y ahora");
  }

  private static StartAgent start(
      String model, String permissionMode, ResumeFrom resume, String schema) {
    return new StartAgent(
        UUID.randomUUID(),
        "TKM-1",
        "/repos/demo",
        "main",
        UUID.randomUUID(),
        "-arregla add",
        List.of("Read"),
        permissionMode,
        model,
        AgentLimits.none(),
        resume,
        null,
        null,
        null,
        schema,
        "codex");
  }
}
