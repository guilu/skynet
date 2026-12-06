package dev.skynet.protocol.runner;

import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * Datos de una invocación del agente: una orden {@link RunnerCommandType#START} o, con {@code
 * resume}, una {@link RunnerCommandType#RESUME}.
 *
 * @param workflowRunId ejecución a la que pertenece el agente; forma parte de la ruta del worktree
 * @param workItemKey clave del trabajo (p. ej. {@code TKM-1}); forma parte del nombre de la rama
 * @param repositoryPath ruta del repositorio en la máquina del runner
 * @param baseBranch rama de partida del worktree
 * @param sessionId id de sesión que el runner fija con {@code --session-id}; al reanudar sin
 *     bifurcar es la sesión que se reanuda
 * @param prompt prompt efectivo
 * @param allowedTools herramientas permitidas; el resto se deniega
 * @param permissionMode modo de permisos del proveedor (p. ej. {@code dontAsk})
 * @param model modelo, o {@code null} para el predeterminado del proveedor
 * @param resume sesión y worktree de partida; solo en {@link RunnerCommandType#RESUME}
 * @param environment variables de entorno adicionales que recibe el agente, siempre dentro de las
 *     que el runner permite ({@code SKYNET_AGENT_ENV}); {@code null} para todas las permitidas
 * @param workspace worktree existente en el que arranca la sesión nueva, o {@code null} para crear
 *     uno; no se combina con {@code resume}
 * @param command comando de shell de una fase {@code command}: el runner lo ejecuta con {@code sh
 *     -c} en el worktree en lugar de lanzar el agente; {@code null} para un agente
 * @param outputSchema JSON Schema de la salida estructurada que debe devolver el agente ({@code
 *     --json-schema}), o {@code null} si no tiene que devolver ninguna. {@code {"$ref": "<ruta>"}}
 *     apunta a un fichero del repositorio, que el runner lee del worktree al arrancar
 * @param provider proveedor que ejecuta el agente ({@link dev.skynet.protocol.AgentProviderKind});
 *     {@code null} para {@code claude-code}. No aplica a un comando.
 * @param memory acceso del agente a la memoria del proyecto ({@link #MEMORY_READ} o {@link
 *     #MEMORY_WRITE}): el runner pide un token de memoria para la invocación y le da las
 *     herramientas MCP de memoria. {@code null} sin memoria; nunca en un comando.
 * @param push rama que sube una fase {@code github-pr} (EN-A): el runner confirma lo que quede sin
 *     confirmar en el worktree y lo sube, en lugar de lanzar un agente; {@code null} si no
 * @param protectedPaths globs relativos al worktree que el agente no puede cambiar (VA-A): Claude
 *     Code los recibe como reglas {@code deny}; los demás proveedores, solo en el prompt. Vacío si
 *     no hay ninguno
 * @param risk si hay que medir el nivel de riesgo del cambio al terminar (AU-A), con lo que suman
 *     el workflow y el repositorio; {@code null} si no
 * @param chat un turno del chat con Skyny (CH-C): sin ejecución, repositorio ni worktree; {@code
 *     null} en un agente de un workflow
 */
public record StartAgent(
    UUID workflowRunId,
    String workItemKey,
    String repositoryPath,
    String baseBranch,
    UUID sessionId,
    String prompt,
    List<String> allowedTools,
    String permissionMode,
    String model,
    AgentLimits limits,
    ResumeFrom resume,
    List<String> environment,
    WorkspaceRef workspace,
    String command,
    String outputSchema,
    String provider,
    String memory,
    PushBranch push,
    List<String> protectedPaths,
    RiskRequest risk,
    ChatTurn chat) {

  public static final String MEMORY_READ = "read";

  /**
   * Dónde van los criterios de revisión del repositorio en el prompt de un juez o un escéptico
   * (ES-B). Ocupa una línea entera; el runner la cambia por {@code .skynet/review.md} o {@code
   * REVIEW.md} del worktree, si hay alguno, o la quita.
   */
  public static final String REVIEW_MARKER = "\n<!-- skynet:review -->\n";

  /**
   * Los ficheros de los criterios de revisión del repositorio (ES-B), en orden: gana el primero que
   * exista. En un workflow con juez quedan protegidos, como un {@code rubricFile}.
   */
  public static final List<String> REVIEW_FILES = List.of(".skynet/review.md", "REVIEW.md");

  /**
   * Cuántos criterios aprendidos lleva el prompt de un juez o un escéptico (AP-C), en una línea
   * entera: {@code <!-- skynet:learned N -->}. El runner la quita y lo dice al tener el worktree.
   */
  public static String learnedMarker(int count) {
    return "\n<!-- skynet:learned " + count + " -->\n";
  }

  public static final String MEMORY_WRITE = "write";

  public StartAgent {
    if (chat == null) {
      Objects.requireNonNull(workflowRunId, "workflowRunId");
      Objects.requireNonNull(repositoryPath, "repositoryPath");
    } else if (workflowRunId != null
        || repositoryPath != null
        || workspace != null
        || command != null
        || outputSchema != null
        || memory != null
        || push != null
        || risk != null) {
      throw new IllegalArgumentException(
          "Un turno del chat no tiene ejecución, repositorio, worktree, comando, salida, memoria,"
              + " push ni riesgo");
    }
    Objects.requireNonNull(sessionId, "sessionId");
    Objects.requireNonNull(prompt, "prompt");
    allowedTools = allowedTools == null ? List.of() : List.copyOf(allowedTools);
    protectedPaths = protectedPaths == null ? List.of() : List.copyOf(protectedPaths);
    limits = limits == null ? AgentLimits.none() : limits;
    environment = environment == null ? null : List.copyOf(environment);
    if (resume != null && workspace != null) {
      throw new IllegalArgumentException("Una reanudación ya trae su worktree");
    }
    if (command != null && resume != null) {
      throw new IllegalArgumentException("Un comando no se reanuda");
    }
    if (command != null && outputSchema != null) {
      throw new IllegalArgumentException("Un comando no devuelve salida estructurada");
    }
    if (memory != null && !MEMORY_READ.equals(memory) && !MEMORY_WRITE.equals(memory)) {
      throw new IllegalArgumentException("memory debe ser read o write: " + memory);
    }
    if (command != null && memory != null) {
      throw new IllegalArgumentException("Un comando no usa la memoria");
    }
    if (push != null
        && (command != null
            || resume != null
            || workspace == null
            || outputSchema != null
            || memory != null)) {
      throw new IllegalArgumentException(
          "Un push solo sube un worktree existente: sin comando, reanudación, salida ni memoria");
    }
  }

  /** Invocación de un workflow (no un turno del chat). */
  public StartAgent(
      UUID workflowRunId,
      String workItemKey,
      String repositoryPath,
      String baseBranch,
      UUID sessionId,
      String prompt,
      List<String> allowedTools,
      String permissionMode,
      String model,
      AgentLimits limits,
      ResumeFrom resume,
      List<String> environment,
      WorkspaceRef workspace,
      String command,
      String outputSchema,
      String provider,
      String memory,
      PushBranch push,
      List<String> protectedPaths,
      RiskRequest risk) {
    this(
        workflowRunId,
        workItemKey,
        repositoryPath,
        baseBranch,
        sessionId,
        prompt,
        allowedTools,
        permissionMode,
        model,
        limits,
        resume,
        environment,
        workspace,
        command,
        outputSchema,
        provider,
        memory,
        push,
        protectedPaths,
        risk,
        null);
  }

  /**
   * Un turno del chat con Skyny (CH-C): sin worktree, con las herramientas que se indican; con
   * {@code resume}, continúa la sesión del turno anterior. {@code provider} es el de la
   * conversación (CV-E); {@code null}, Claude Code.
   */
  public static StartAgent chatTurn(
      ChatTurn chat,
      String provider,
      UUID sessionId,
      String prompt,
      List<String> allowedTools,
      String model,
      AgentLimits limits,
      ResumeFrom resume) {
    return new StartAgent(
        null,
        null,
        null,
        null,
        sessionId,
        prompt,
        allowedTools,
        "dontAsk",
        model,
        limits,
        resume,
        List.of(),
        null,
        null,
        null,
        provider,
        null,
        null,
        List.of(),
        null,
        Objects.requireNonNull(chat, "chat"));
  }

  /** Si es un turno del chat con Skyny. */
  public boolean isChatTurn() {
    return chat != null;
  }

  /** Invocación sin medir el riesgo. */
  public StartAgent(
      UUID workflowRunId,
      String workItemKey,
      String repositoryPath,
      String baseBranch,
      UUID sessionId,
      String prompt,
      List<String> allowedTools,
      String permissionMode,
      String model,
      AgentLimits limits,
      ResumeFrom resume,
      List<String> environment,
      WorkspaceRef workspace,
      String command,
      String outputSchema,
      String provider,
      String memory,
      PushBranch push,
      List<String> protectedPaths) {
    this(
        workflowRunId,
        workItemKey,
        repositoryPath,
        baseBranch,
        sessionId,
        prompt,
        allowedTools,
        permissionMode,
        model,
        limits,
        resume,
        environment,
        workspace,
        command,
        outputSchema,
        provider,
        memory,
        push,
        protectedPaths,
        null);
  }

  /** Invocación sin rutas protegidas. */
  public StartAgent(
      UUID workflowRunId,
      String workItemKey,
      String repositoryPath,
      String baseBranch,
      UUID sessionId,
      String prompt,
      List<String> allowedTools,
      String permissionMode,
      String model,
      AgentLimits limits,
      ResumeFrom resume,
      List<String> environment,
      WorkspaceRef workspace,
      String command,
      String outputSchema,
      String provider,
      String memory,
      PushBranch push) {
    this(
        workflowRunId,
        workItemKey,
        repositoryPath,
        baseBranch,
        sessionId,
        prompt,
        allowedTools,
        permissionMode,
        model,
        limits,
        resume,
        environment,
        workspace,
        command,
        outputSchema,
        provider,
        memory,
        push,
        List.of());
  }

  /** Invocación que no sube ninguna rama. */
  public StartAgent(
      UUID workflowRunId,
      String workItemKey,
      String repositoryPath,
      String baseBranch,
      UUID sessionId,
      String prompt,
      List<String> allowedTools,
      String permissionMode,
      String model,
      AgentLimits limits,
      ResumeFrom resume,
      List<String> environment,
      WorkspaceRef workspace,
      String command,
      String outputSchema,
      String provider,
      String memory) {
    this(
        workflowRunId,
        workItemKey,
        repositoryPath,
        baseBranch,
        sessionId,
        prompt,
        allowedTools,
        permissionMode,
        model,
        limits,
        resume,
        environment,
        workspace,
        command,
        outputSchema,
        provider,
        memory,
        null);
  }

  /** Invocación sin memoria. */
  public StartAgent(
      UUID workflowRunId,
      String workItemKey,
      String repositoryPath,
      String baseBranch,
      UUID sessionId,
      String prompt,
      List<String> allowedTools,
      String permissionMode,
      String model,
      AgentLimits limits,
      ResumeFrom resume,
      List<String> environment,
      WorkspaceRef workspace,
      String command,
      String outputSchema,
      String provider) {
    this(
        workflowRunId,
        workItemKey,
        repositoryPath,
        baseBranch,
        sessionId,
        prompt,
        allowedTools,
        permissionMode,
        model,
        limits,
        resume,
        environment,
        workspace,
        command,
        outputSchema,
        provider,
        null);
  }

  /** Invocación de Claude Code (o un comando). */
  public StartAgent(
      UUID workflowRunId,
      String workItemKey,
      String repositoryPath,
      String baseBranch,
      UUID sessionId,
      String prompt,
      List<String> allowedTools,
      String permissionMode,
      String model,
      AgentLimits limits,
      ResumeFrom resume,
      List<String> environment,
      WorkspaceRef workspace,
      String command,
      String outputSchema) {
    this(
        workflowRunId,
        workItemKey,
        repositoryPath,
        baseBranch,
        sessionId,
        prompt,
        allowedTools,
        permissionMode,
        model,
        limits,
        resume,
        environment,
        workspace,
        command,
        outputSchema,
        null);
  }

  /** La misma invocación con otro {@code outputSchema}. */
  public StartAgent withOutputSchema(String schema) {
    return new StartAgent(
        workflowRunId,
        workItemKey,
        repositoryPath,
        baseBranch,
        sessionId,
        prompt,
        allowedTools,
        permissionMode,
        model,
        limits,
        resume,
        environment,
        workspace,
        command,
        schema,
        provider,
        memory,
        push,
        protectedPaths,
        risk,
        chat);
  }

  /** La misma invocación con otro prompt (el runner pone los criterios del repositorio, ES-B). */
  public StartAgent withPrompt(String other) {
    return new StartAgent(
        workflowRunId,
        workItemKey,
        repositoryPath,
        baseBranch,
        sessionId,
        other,
        allowedTools,
        permissionMode,
        model,
        limits,
        resume,
        environment,
        workspace,
        command,
        outputSchema,
        provider,
        memory,
        push,
        protectedPaths,
        risk,
        chat);
  }

  /** Proveedor efectivo: {@code claude-code} si no se indica. */
  public String providerOrDefault() {
    return provider == null ? dev.skynet.protocol.AgentProviderKind.CLAUDE_CODE.id() : provider;
  }

  /** Invocación sin salida estructurada. */
  public StartAgent(
      UUID workflowRunId,
      String workItemKey,
      String repositoryPath,
      String baseBranch,
      UUID sessionId,
      String prompt,
      List<String> allowedTools,
      String permissionMode,
      String model,
      AgentLimits limits,
      ResumeFrom resume,
      List<String> environment,
      WorkspaceRef workspace,
      String command) {
    this(
        workflowRunId,
        workItemKey,
        repositoryPath,
        baseBranch,
        sessionId,
        prompt,
        allowedTools,
        permissionMode,
        model,
        limits,
        resume,
        environment,
        workspace,
        command,
        null);
  }

  /** Invocación de un agente (no un comando). */
  public StartAgent(
      UUID workflowRunId,
      String workItemKey,
      String repositoryPath,
      String baseBranch,
      UUID sessionId,
      String prompt,
      List<String> allowedTools,
      String permissionMode,
      String model,
      AgentLimits limits,
      ResumeFrom resume,
      List<String> environment,
      WorkspaceRef workspace) {
    this(
        workflowRunId,
        workItemKey,
        repositoryPath,
        baseBranch,
        sessionId,
        prompt,
        allowedTools,
        permissionMode,
        model,
        limits,
        resume,
        environment,
        workspace,
        null);
  }

  /** Invocación que no parte de un worktree existente (o que lo trae en {@code resume}). */
  public StartAgent(
      UUID workflowRunId,
      String workItemKey,
      String repositoryPath,
      String baseBranch,
      UUID sessionId,
      String prompt,
      List<String> allowedTools,
      String permissionMode,
      String model,
      AgentLimits limits,
      ResumeFrom resume,
      List<String> environment) {
    this(
        workflowRunId,
        workItemKey,
        repositoryPath,
        baseBranch,
        sessionId,
        prompt,
        allowedTools,
        permissionMode,
        model,
        limits,
        resume,
        environment,
        null,
        null);
  }
}
