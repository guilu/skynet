package dev.skynet.controlplane.definition;

import dev.skynet.controlplane.definition.Problem.Severity;
import dev.skynet.controlplane.definition.StageDefinition.Approval;
import dev.skynet.controlplane.definition.StageDefinition.ChildDefinition;
import dev.skynet.controlplane.definition.StageDefinition.Dependency;
import dev.skynet.controlplane.definition.StageDefinition.Retry;
import dev.skynet.controlplane.definition.StageDefinition.Risk;
import dev.skynet.controlplane.definition.StageDefinition.WorkspaceMode;
import dev.skynet.controlplane.project.AgentPolicy;
import dev.skynet.controlplane.workitem.WorkItemType;
import dev.skynet.protocol.AgentFailure;
import dev.skynet.protocol.AgentProviderKind;
import dev.skynet.protocol.runner.StartAgent;
import dev.skynet.protocol.runner.VerificationCheck;
import java.io.StringReader;
import java.math.BigDecimal;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.yaml.snakeyaml.DumperOptions;
import org.yaml.snakeyaml.LoaderOptions;
import org.yaml.snakeyaml.Yaml;
import org.yaml.snakeyaml.constructor.SafeConstructor;
import org.yaml.snakeyaml.error.Mark;
import org.yaml.snakeyaml.error.MarkedYAMLException;
import org.yaml.snakeyaml.error.YAMLException;
import org.yaml.snakeyaml.nodes.MappingNode;
import org.yaml.snakeyaml.nodes.Node;
import org.yaml.snakeyaml.nodes.NodeTuple;
import org.yaml.snakeyaml.nodes.ScalarNode;
import org.yaml.snakeyaml.nodes.SequenceNode;
import org.yaml.snakeyaml.nodes.Tag;

/**
 * Lee el YAML de un workflow (§11) y lo valida: forma, nombres, referencias entre fases y agentes,
 * ciclos, variables de los prompts y lo que el motor aún no ejecuta. Cada problema lleva su línea y
 * su columna. No lanza excepciones por el contenido del documento.
 *
 * <p>Las claves que admite cada objeto son las mismas que las del JSON Schema de {@code protocol}
 * ({@code workflow-definition.schema.json}), que usa el editor de la web; un test lo comprueba.
 */
public final class DefinitionParser {

  /** Tamaño máximo del YAML, en caracteres. */
  public static final int MAX_SOURCE = 256 * 1024;

  static final Set<String> ROOT_KEYS =
      Set.of(
          "id",
          "version",
          "name",
          "description",
          "inputs",
          "agents",
          "stages",
          "protected",
          "risk",
          "workItemTypes");
  static final Set<String> RISK_KEYS = Set.of("paths", "patterns");
  static final Set<String> INPUT_KEYS = Set.of("type", "required", "default", "description");
  static final Set<String> AGENT_KEYS =
      Set.of(
          "description",
          "prompt",
          "tools",
          "permissionMode",
          "limits",
          "model",
          "provider",
          "output",
          "onQuota",
          "fallback");
  static final Set<String> FALLBACK_KEYS = Set.of("provider", "model");
  static final Set<String> LIMIT_KEYS = Set.of("maxTurns", "maxBudgetUsd", "timeoutMinutes");
  static final Set<String> STAGE_KEYS =
      Set.of(
          "id",
          "name",
          "description",
          "type",
          "agent",
          "prompt",
          "dependsOn",
          "workspace",
          "workspaceFrom",
          "command",
          "children",
          "condition",
          "outputSchema",
          "artifacts",
          "checks",
          "scope",
          "protected",
          "allowTestRemoval",
          "action",
          "risk",
          "revise",
          "autoApprove",
          "retry",
          "timeout",
          "phase",
          "memory",
          "pullRequest",
          "required",
          "ifNoChecks",
          "fix",
          "maxRounds",
          "method",
          "deleteBranch",
          "judge",
          "guide");
  static final Set<String> CHILD_KEYS = Set.of("id", "agent", "prompt", "retry");
  static final Set<String> RETRY_KEYS = Set.of("maxAttempts", "on", "delay");
  static final Set<String> PULL_REQUEST_KEYS = Set.of("title", "body", "base", "draft", "labels");

  /** Lo que espera como mucho una fase {@code github-check} sin {@code timeout} (EN-B). */
  static final Duration CI_TIMEOUT = Duration.ofMinutes(60);

  /**
   * Lo que intenta fusionar como mucho una fase {@code github-merge} sin {@code timeout} (EN-C).
   */
  static final Duration MERGE_TIMEOUT = Duration.ofMinutes(30);

  /** Las claves de una fase {@code github-merge} (EN-C). */
  static final List<String> MERGE_KEYS = List.of("method", "deleteBranch");

  /** Las claves del bloque {@code judge} de una fase {@code verification} (VA-B). */
  static final Set<String> GUIDE_KEYS = Set.of("path", "agent", "skip", "ifMissing");

  static final Set<String> JUDGE_KEYS =
      Set.of(
          "agents",
          "rubric",
          "rubricFile",
          "threshold",
          "refute",
          "refuteAgent",
          "minRisk",
          "refuteMinRisk");

  /** Las claves de un juez de {@code judge.agents} escrito como objeto. */
  static final Set<String> JUDGE_AGENT_KEYS = Set.of("agent", "lens");

  /** Las claves de un criterio de {@code judge.rubric}. */
  static final Set<String> CRITERION_KEYS = Set.of("id", "text", "weight", "required");

  /** El id de un criterio de la rúbrica. */
  static final Pattern CRITERION_ID = Pattern.compile("[a-z][a-z0-9_-]{0,39}");

  /** Las claves de una fase {@code github-check} (EN-B). */
  static final List<String> CI_KEYS = List.of("required", "ifNoChecks", "fix", "maxRounds");

  /** La condición que dice si el repositorio de la ejecución está en GitHub con acceso (EN-A). */
  public static final String REPOSITORY_GITHUB = "repository.github";

  /** Claves de §11 que llegan con hitos posteriores, con el hito que las ejecuta. */
  static final Map<String, String> FUTURE_STAGE_KEYS = Map.of("promptTemplate", "S3");

  /** Lo más que puede durar una fase con {@code timeout}: una semana. */
  static final Duration MAX_TIMEOUT = Duration.ofDays(7);

  /** Variables que puede usar un prompt, además de {@code inputs.<nombre>}. */
  static final List<String> CONTEXT_VARIABLES =
      List.of(
          "workItem.key",
          "workItem.title",
          "workItem.description",
          "workItem.type",
          "workItem.externalRef",
          "project.key",
          "project.name",
          "project.slug");

  /** Ids que chocarían con rutas de la API ({@code /api/workflows/schema}) o de la web. */
  static final Set<String> RESERVED_KEYS = Set.of("schema", "validate", "new");

  static final Pattern KEY = Pattern.compile("[a-z][a-z0-9-]{1,48}");
  static final Pattern NAME = Pattern.compile("[a-z][a-z0-9-]{0,63}");
  static final Pattern INPUT_NAME = Pattern.compile("[A-Za-z]\\w{0,63}");
  static final Pattern TOOL = Pattern.compile("[A-Za-z]\\w*(\\(.+\\))?");
  static final Pattern MODEL = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._:/\\[\\]-]{0,99}");

  /** Campos de la salida estructurada: los leen las condiciones como {@code fase.campo}. */
  static final Pattern OUTPUT_FIELD = Pattern.compile("[A-Za-z]\\w{0,63}");

  static final List<String> OUTPUT_TYPES =
      List.of("boolean", "string", "number", "integer", "array", "object");

  /** Proveedores que llegan con el hito de proveedores, después de W3. */
  static final Set<String> FUTURE_PROVIDERS = Set.of("opencode");

  /** Proveedores que el motor ya ejecuta además de Claude Code. */
  static final Set<String> PROVIDERS = Set.of(AgentDefinition.CODEX, AgentDefinition.ANTIGRAVITY);

  private static final Pattern VARIABLE = Pattern.compile("\\{\\{([^{}]*)}}");

  private DefinitionParser() {}

  /**
   * Lo que se espera del documento al guardarlo como una versión concreta.
   *
   * @param key clave del workflow, que no puede cambiar; {@code null} si es nuevo
   * @param version número de la versión que se guarda; {@code null} si no se sabe
   * @param published si es una versión ya publicada que se vuelve a leer para ejecutarla o
   *     enseñarla: lo que se endureció después de publicarla (un {@code type: array} sin {@code
   *     items}) es un aviso y no un error, para que siga leyéndose
   */
  public record Expectations(String key, Integer version, boolean published) {
    public static final Expectations NONE = new Expectations(null, null);

    public Expectations(String key, Integer version) {
      this(key, version, false);
    }

    /** Una versión publicada de {@code key}. */
    public static Expectations published(String key) {
      return new Expectations(key, null, true);
    }
  }

  /**
   * Resultado de leer el documento.
   *
   * @param key clave leída, o {@code null} si no se pudo leer
   * @param definition el workflow, o {@code null} si el documento no tiene la forma básica
   * @param versionSpan posición del valor de {@code version}, para reescribirlo; o {@code null}
   */
  public record Parsed(
      String key, WorkflowDefinition definition, Validation validation, Span versionSpan) {}

  /** Tramo del texto, como índices {@code [start, end)}. */
  public record Span(int start, int end) {}

  public static Parsed parse(String source, Expectations expect) {
    return new Reader(source == null ? "" : source, expect).read();
  }

  /** Copia el YAML cambiando el valor de {@code version}, si lo tiene. */
  public static String withVersion(String source, int version) {
    if (source == null) {
      return null;
    }
    Parsed parsed = parse(source, Expectations.NONE);
    Span span = parsed.versionSpan();
    if (span == null) {
      return source;
    }
    return source.substring(0, span.start()) + version + source.substring(span.end());
  }

  private static final class Reader {

    private final String source;
    private final Expectations expect;
    private final List<Problem> problems = new ArrayList<>();
    private Span versionSpan;

    /** Las rutas protegidas de todo el workflow ({@code protected} en la raíz, VA-A). */
    private List<String> workflowProtected = List.of();

    Reader(String source, Expectations expect) {
      this.source = source;
      this.expect = expect;
    }

    Parsed read() {
      if (source.length() > MAX_SOURCE) {
        error(null, "", "El YAML ocupa más de " + MAX_SOURCE / 1024 + " KB");
        return done(null, null);
      }
      Node root;
      try {
        LoaderOptions options = new LoaderOptions();
        options.setMaxAliasesForCollections(20);
        options.setAllowDuplicateKeys(true);
        options.setCodePointLimit(MAX_SOURCE * 4);
        List<Node> documents = new ArrayList<>();
        new Yaml(new SafeConstructor(options))
            .composeAll(new StringReader(source))
            .forEach(documents::add);
        if (documents.size() > 1) {
          error(documents.get(1), "", "El YAML tiene más de un documento (---): deja solo uno");
          return done(null, null);
        }
        root = documents.isEmpty() ? null : documents.get(0);
      } catch (MarkedYAMLException e) {
        Mark mark = e.getProblemMark() != null ? e.getProblemMark() : e.getContextMark();
        add(
            Severity.ERROR,
            "",
            mark == null ? null : mark.getLine() + 1,
            mark == null ? null : mark.getColumn() + 1,
            "El YAML no se puede leer: " + yamlProblem(e));
        return done(null, null);
      } catch (YAMLException e) {
        error(null, "", "El YAML no se puede leer: " + e.getMessage());
        return done(null, null);
      }
      if (root == null || isNull(root)) {
        error(null, "", "El documento está vacío: hacen falta al menos `id` y `stages`");
        return done(null, null);
      }
      Map<String, Entry> fields = mapping(root, "", ROOT_KEYS, Map.of());
      if (fields == null) {
        return done(null, null);
      }

      String key = rootKey(root, fields.get("id"));
      version(fields.get("version"));
      String name = text(fields.get("name"), "name");
      String description = text(fields.get("description"), "description");
      List<InputDefinition> inputs = inputs(fields.get("inputs"));
      List<AgentDefinition> agents = agents(fields.get("agents"));
      workflowProtected = globs(fields.get("protected"), "protected", "protected");
      RiskSpec risk = risk(fields.get("risk"));
      List<WorkItemType> workItemTypes = workItemTypes(fields.get("workItemTypes"));
      Entry stagesEntry = fields.get("stages");
      if (stagesEntry != null) {
        List<String> all = new ArrayList<>(workflowProtected);
        rubricFiles(stagesEntry.value()).stream().filter(f -> !all.contains(f)).forEach(all::add);
        if (hasJudge(stagesEntry.value())) {
          StartAgent.REVIEW_FILES.stream().filter(f -> !all.contains(f)).forEach(all::add);
        }
        workflowProtected = List.copyOf(all);
      }
      if (stagesEntry == null) {
        error(root, "stages", "Falta `stages`: la lista de fases del workflow");
        return done(key, null);
      }
      List<StageAt> stages = stages(stagesEntry);
      if (stages == null) {
        return done(key, null);
      }
      checkStages(stages, inputs, agents);
      if (key == null) {
        return done(null, null);
      }
      WorkflowDefinition definition =
          new WorkflowDefinition(
              key,
              name,
              description,
              inputs,
              agents,
              stages.stream().map(StageAt::stage).toList(),
              risk,
              workItemTypes);
      return done(key, definition);
    }

    /**
     * {@code risk} en la raíz (AU-A): rutas y patrones que suben un cambio a nivel 2. Cada patrón
     * tiene que ser una expresión regular válida.
     */
    private RiskSpec risk(Entry entry) {
      if (entry == null || isNull(entry.value())) {
        return RiskSpec.NONE;
      }
      Map<String, Entry> fields = mapping(entry.value(), "risk", RISK_KEYS, Map.of());
      if (fields == null) {
        return RiskSpec.NONE;
      }
      List<String> paths = globs(fields.get("paths"), "risk.paths", "paths");
      List<String> patterns = new ArrayList<>();
      Entry patternsEntry = fields.get("patterns");
      if (patternsEntry != null && !isNull(patternsEntry.value())) {
        if (!(patternsEntry.value() instanceof SequenceNode sequence)) {
          error(
              patternsEntry.value(),
              "risk.patterns",
              "`patterns` debe ser una lista de expresiones regulares, p. ej. `patterns:"
                  + " [\"stripe\\\\.\"]`");
        } else {
          for (int i = 0; i < sequence.getValue().size(); i++) {
            Node item = sequence.getValue().get(i);
            String regex = scalarText(item, "risk.patterns[" + i + "]");
            if (regex == null) {
              continue;
            }
            try {
              java.util.regex.Pattern.compile(regex);
            } catch (java.util.regex.PatternSyntaxException e) {
              error(
                  item,
                  "risk.patterns[" + i + "]",
                  "`" + regex + "` no es una expresión regular válida: " + e.getDescription());
              continue;
            }
            if (!patterns.contains(regex)) {
              patterns.add(regex);
            }
          }
        }
      }
      return new RiskSpec(paths, patterns);
    }

    /**
     * Los {@code judge.rubricFile} de las fases (VA-B), leídos del YAML sin validar: quedan
     * protegidos en todas las fases de agente, para que nadie cambie la rúbrica con la que se le
     * juzga. Los errores se dan al leer cada fase.
     */
    private static List<String> rubricFiles(Node stages) {
      List<String> files = new ArrayList<>();
      if (!(stages instanceof SequenceNode sequence)) {
        return files;
      }
      for (Node stage : sequence.getValue()) {
        Node judge = child(stage, "judge");
        Node file = judge == null ? null : child(judge, "rubricFile");
        if (file instanceof ScalarNode scalar
            && !isNull(file)
            && insideRepository(scalar.getValue())
            && !files.contains(scalar.getValue())) {
          files.add(scalar.getValue());
        }
      }
      return files;
    }

    /**
     * Si alguna fase tiene {@code judge}: entonces los criterios del repositorio (ES-B) quedan
     * protegidos, para que ningún agente cambie cómo se le revisa.
     */
    private static boolean hasJudge(Node stages) {
      return stages instanceof SequenceNode sequence
          && sequence.getValue().stream().anyMatch(stage -> child(stage, "judge") != null);
    }

    /** El valor de la clave {@code key} de un objeto del YAML, o {@code null}. */
    private static Node child(Node node, String key) {
      if (!(node instanceof MappingNode mapping)) {
        return null;
      }
      for (NodeTuple tuple : mapping.getValue()) {
        if (tuple.getKeyNode() instanceof ScalarNode k && k.getValue().equals(key)) {
          return tuple.getValueNode();
        }
      }
      return null;
    }

    private Parsed done(String key, WorkflowDefinition definition) {
      List<Problem> sorted = new ArrayList<>(problems);
      sorted.sort(
          (a, b) -> {
            int la = a.line() == null ? 0 : a.line();
            int lb = b.line() == null ? 0 : b.line();
            if (la != lb) {
              return Integer.compare(la, lb);
            }
            int ca = a.column() == null ? 0 : a.column();
            int cb = b.column() == null ? 0 : b.column();
            return Integer.compare(ca, cb);
          });
      return new Parsed(key, definition, Validation.of(sorted), versionSpan);
    }

    // ---- Raíz ---------------------------------------------------------------------------------

    private String rootKey(Node root, Entry entry) {
      if (entry == null) {
        error(root, "id", "Falta `id`: la clave del workflow, p. ej. `id: revisar-y-corregir`");
        return null;
      }
      String key = text(entry, "id");
      if (key == null) {
        return null;
      }
      if (!KEY.matcher(key).matches()) {
        error(
            entry.value(),
            "id",
            "`"
                + key
                + "` no vale como id: usa de 2 a 49 minúsculas, números y guiones, empezando por"
                + " una letra");
        return null;
      }
      if (RESERVED_KEYS.contains(key)) {
        error(entry.value(), "id", "`" + key + "` está reservado: elige otro id");
        return null;
      }
      if (expect.key() != null && !expect.key().equals(key)) {
        error(
            entry.value(),
            "id",
            "El id de un workflow no se puede cambiar: este es `" + expect.key() + "`");
        return expect.key();
      }
      return key;
    }

    private void version(Entry entry) {
      if (entry == null) {
        return;
      }
      Integer version = integer(entry, "version", 1, Integer.MAX_VALUE);
      if (version == null) {
        return;
      }
      if (entry.value() instanceof ScalarNode scalar) {
        versionSpan = new Span(scalar.getStartMark().getIndex(), scalar.getEndMark().getIndex());
      }
      if (expect.version() != null && !expect.version().equals(version)) {
        warning(
            entry.value(),
            "version",
            "La versión la pone Skynet: esta se guardará como la "
                + expect.version()
                + ", no la "
                + version);
      }
    }

    // ---- Inputs -------------------------------------------------------------------------------

    private List<InputDefinition> inputs(Entry entry) {
      List<InputDefinition> inputs = new ArrayList<>();
      if (entry == null || isNull(entry.value())) {
        return inputs;
      }
      Map<String, Entry> byName = mapping(entry.value(), "inputs", null, Map.of());
      if (byName == null) {
        return inputs;
      }
      byName.forEach(
          (name, input) -> {
            String path = "inputs." + name;
            if (!INPUT_NAME.matcher(name).matches()) {
              error(
                  input.key(),
                  path,
                  "`"
                      + name
                      + "` no vale como nombre de dato: usa letras, números y _ empezando por una"
                      + " letra");
              return;
            }
            Map<String, Entry> fields = mapping(input.value(), path, INPUT_KEYS, Map.of());
            if (fields == null) {
              return;
            }
            String type = "string";
            Entry typeEntry = fields.get("type");
            if (typeEntry != null) {
              String value = text(typeEntry, path + ".type");
              if (value != null && !InputDefinition.TYPES.contains(value)) {
                error(
                    typeEntry.value(),
                    path + ".type",
                    "Tipo `"
                        + value
                        + "` desconocido"
                        + suggestion(value, InputDefinition.TYPES)
                        + ". Admite: "
                        + String.join(", ", InputDefinition.TYPES));
              } else if (value != null) {
                type = value;
              }
            }
            boolean required = bool(fields.get("required"), path + ".required") == Boolean.TRUE;
            Object defaultValue = defaultValue(fields.get("default"), path + ".default", type);
            inputs.add(
                new InputDefinition(
                    name,
                    type,
                    required,
                    defaultValue,
                    text(fields.get("description"), path + ".description")));
          });
      return inputs;
    }

    private Object defaultValue(Entry entry, String path, String type) {
      if (entry == null || isNull(entry.value())) {
        return null;
      }
      return switch (type) {
        case "number" -> decimal(entry, path, null, null);
        case "boolean" -> bool(entry, path);
        default -> text(entry, path);
      };
    }

    // ---- Agentes ------------------------------------------------------------------------------

    private List<AgentDefinition> agents(Entry entry) {
      List<AgentDefinition> agents = new ArrayList<>();
      if (entry == null || isNull(entry.value())) {
        return agents;
      }
      Map<String, Entry> byName = mapping(entry.value(), "agents", null, Map.of());
      if (byName == null) {
        return agents;
      }
      byName.forEach(
          (name, agent) -> {
            String path = "agents." + name;
            if (!NAME.matcher(name).matches()) {
              error(
                  agent.key(),
                  path,
                  "`"
                      + name
                      + "` no vale como nombre de agente: usa minúsculas, números y guiones,"
                      + " empezando por una letra");
              return;
            }
            Map<String, Entry> fields = mapping(agent.value(), path, AGENT_KEYS, Map.of());
            if (fields == null) {
              return;
            }
            String prompt = text(fields.get("prompt"), path + ".prompt");
            List<String> tools = tools(fields.get("tools"), path + ".tools");
            String permissionMode = permissionMode(fields.get("permissionMode"), path);
            String model = model(fields.get("model"), path + ".model");
            String provider = provider(fields.get("provider"), path + ".provider");
            AgentProviderKind kind =
                provider == null ? null : AgentProviderKind.byId(provider).orElse(null);
            if (tools != null && kind != null && kind != AgentProviderKind.CLAUDE_CODE) {
              warning(
                  fields.get("tools").value(),
                  path + ".tools",
                  kind.displayName()
                      + " no admite una lista de herramientas: se ignora. Lo que puede hacer lo"
                      + " fija `permissionMode` (`plan` es solo lectura)");
            }
            Map<String, Object> output = output(fields.get("output"), path + ".output", "output");
            AgentDefinition.Fallback fallback =
                fallback(fields.get("fallback"), path + ".fallback", provider);
            String onQuota = onQuota(fields.get("onQuota"), path + ".onQuota", fallback);
            Integer maxTurns = null;
            BigDecimal maxBudgetUsd = null;
            Integer timeoutMinutes = null;
            Entry limitsEntry = fields.get("limits");
            if (limitsEntry != null && !isNull(limitsEntry.value())) {
              Map<String, Entry> limits =
                  mapping(limitsEntry.value(), path + ".limits", LIMIT_KEYS, Map.of());
              if (limits != null) {
                maxTurns = integer(limits.get("maxTurns"), path + ".limits.maxTurns", 1, 1000);
                if (maxTurns != null
                    && kind != null
                    && !kind.supports(AgentProviderKind.Capability.MAX_TURNS)) {
                  warning(
                      limits.get("maxTurns").value(),
                      path + ".limits.maxTurns",
                      kind.displayName()
                          + " no admite `maxTurns`: se ignora. Acota el agente con `maxBudgetUsd`"
                          + " o `timeoutMinutes`");
                  maxTurns = null;
                }
                maxBudgetUsd =
                    decimal(
                        limits.get("maxBudgetUsd"),
                        path + ".limits.maxBudgetUsd",
                        new BigDecimal("0.01"),
                        new BigDecimal("1000"));
                timeoutMinutes =
                    integer(limits.get("timeoutMinutes"), path + ".limits.timeoutMinutes", 1, 1440);
              }
            }
            agents.add(
                new AgentDefinition(
                    name,
                    text(fields.get("description"), path + ".description"),
                    prompt,
                    tools,
                    permissionMode,
                    maxTurns,
                    maxBudgetUsd,
                    timeoutMinutes,
                    model,
                    provider,
                    output,
                    onQuota,
                    fallback));
          });
      return agents;
    }

    /**
     * {@code onQuota} de un agente (CQ-A): {@code wait}, {@code fail} o, con reserva, {@code
     * fallback} (CQ-B).
     */
    private String onQuota(Entry entry, String path, AgentDefinition.Fallback fallback) {
      String value = text(entry, path);
      if (value == null) {
        return null;
      }
      if (AgentDefinition.ON_QUOTA_FALLBACK.equals(value)) {
        if (fallback == null) {
          error(
              entry.value(),
              path,
              "`onQuota: fallback` necesita un proveedor de reserva: añade `fallback: {provider:"
                  + " codex, model: …}` al agente");
          return null;
        }
        return value;
      }
      if (!AgentDefinition.ON_QUOTA_WAIT.equals(value)
          && !AgentDefinition.ON_QUOTA_FAIL.equals(value)) {
        error(
            entry.value(),
            path,
            "`onQuota` vale `wait` (esperar a que se renueve la cuota), `fail` (fallar en cuanto"
                + " se acabe) o `fallback` (cambiar al proveedor de reserva); no `"
                + value
                + "`");
        return null;
      }
      if (fallback != null) {
        warning(
            entry.value(),
            path,
            "Con `onQuota: "
                + value
                + "` el agente no usa nunca su `fallback`: quítalo o pon `onQuota: fallback`");
      }
      return value;
    }

    /**
     * {@code fallback} de un agente (CQ-B): un proveedor que se pueda ejecutar, distinto del suyo,
     * y un modelo opcional.
     */
    private AgentDefinition.Fallback fallback(Entry entry, String path, String agentProvider) {
      if (entry == null || isNull(entry.value())) {
        return null;
      }
      Map<String, Entry> fields = mapping(entry.value(), path, FALLBACK_KEYS, Map.of());
      if (fields == null) {
        return null;
      }
      Entry providerEntry = fields.get("provider");
      if (providerEntry == null || text(providerEntry, path + ".provider") == null) {
        error(
            entry.value(),
            path,
            "`fallback` necesita `provider`: el proveedor que sigue si este se queda sin cuota ("
                + AgentDefinition.CLAUDE_CODE
                + ", "
                + AgentDefinition.CODEX
                + " o "
                + AgentDefinition.ANTIGRAVITY
                + ")");
        return null;
      }
      String provider = provider(providerEntry, path + ".provider");
      String model = model(fields.get("model"), path + ".model");
      if (provider == null
          || AgentDefinition.GEMINI.equals(provider)
          || FUTURE_PROVIDERS.contains(provider)) {
        return null;
      }
      if (provider.equals(agentProvider)) {
        error(
            providerEntry.value(),
            path + ".provider",
            "La reserva tiene que ser otro proveedor: la cuota es de la cuenta, así que `"
                + provider
                + "` también estaría sin ella. Cambiar de cuenta llegará con FL");
        return null;
      }
      return new AgentDefinition.Fallback(provider, model);
    }

    /**
     * El JSON Schema de la salida estructurada de un agente: un objeto con sus campos en {@code
     * properties}, cada uno con su {@code type}. Lo demás (descripciones, {@code required}...) pasa
     * tal cual a Claude Code, que valida la salida contra él.
     */
    private Map<String, Object> output(Entry entry, String path, String key) {
      if (entry == null || isNull(entry.value())) {
        return null;
      }
      String example =
          ", p. ej. `"
              + key
              + ": {type: object, properties: {hasBlockingFindings: {type: boolean}}}`";
      if (!(entry.value() instanceof MappingNode mapping)) {
        error(
            entry.value(),
            path,
            "`"
                + key
                + "` debe ser un JSON Schema de un objeto"
                + (key.equals("outputSchema") ? " o la ruta de un fichero del repositorio" : "")
                + example);
        return null;
      }
      Map<String, Node> schema = new LinkedHashMap<>();
      for (NodeTuple tuple : mapping.getValue()) {
        if (tuple.getKeyNode() instanceof ScalarNode name) {
          schema.put(name.getValue(), tuple.getValueNode());
        }
      }
      Node type = schema.get("type");
      if (!(type instanceof ScalarNode kind) || !kind.getValue().equals("object")) {
        error(
            type == null ? entry.key() : type,
            path + ".type",
            "La salida estructurada tiene que ser un objeto: pon `type: object` y sus campos en"
                + " `properties`");
        return null;
      }
      Node properties = schema.get("properties");
      if (!(properties instanceof MappingNode fields) || fields.getValue().isEmpty()) {
        error(
            properties == null ? entry.key() : properties,
            path + ".properties",
            "A `" + key + "` le faltan sus campos en `properties`" + example);
        return null;
      }
      boolean valid = true;
      for (NodeTuple field : fields.getValue()) {
        String name = field.getKeyNode() instanceof ScalarNode k ? k.getValue() : "";
        String fieldPath = path + ".properties." + name;
        if (!OUTPUT_FIELD.matcher(name).matches()) {
          error(
              field.getKeyNode(),
              fieldPath,
              "`"
                  + name
                  + "` no vale como campo de `"
                  + key
                  + "`: usa letras, números y `_`, empezando por"
                  + " una letra");
          valid = false;
          continue;
        }
        Node fieldType =
            field.getValueNode() instanceof MappingNode m
                ? m.getValue().stream()
                    .filter(
                        t -> t.getKeyNode() instanceof ScalarNode k && k.getValue().equals("type"))
                    .map(NodeTuple::getValueNode)
                    .findFirst()
                    .orElse(null)
                : null;
        if (!(fieldType instanceof ScalarNode ft) || !OUTPUT_TYPES.contains(ft.getValue())) {
          error(
              fieldType == null ? field.getKeyNode() : fieldType,
              fieldPath + ".type",
              "El campo `"
                  + name
                  + "` de `"
                  + key
                  + "` necesita `type`: "
                  + String.join(", ", OUTPUT_TYPES));
          valid = false;
        }
      }
      if (!arraysHaveItems(mapping, path, key)) {
        valid = false;
      }
      if (!valid) {
        return null;
      }
      @SuppressWarnings("unchecked")
      Map<String, Object> plain = (Map<String, Object>) plain(entry.value());
      return plain;
    }

    /**
     * Que cada {@code type: array} del schema diga cómo son sus elementos en {@code items}: Gemini
     * (Antigravity) rechaza la petición entera si falta («properties[x].items: missing field»). Es
     * un error que impide publicar, salvo al volver a leer una versión ya publicada ({@link
     * Expectations#published()}): ahí es un aviso, para que se siga leyendo y ejecutando.
     *
     * @return si el schema vale (con una versión publicada, siempre)
     */
    private boolean arraysHaveItems(Node node, String path, String key) {
      boolean valid = true;
      switch (node) {
        case MappingNode mapping -> {
          Node type = null;
          boolean items = false;
          for (NodeTuple tuple : mapping.getValue()) {
            if (!(tuple.getKeyNode() instanceof ScalarNode name)) {
              continue;
            }
            switch (name.getValue()) {
              case "type" -> type = tuple.getValueNode();
              case "items" -> items = true;
              default -> {}
            }
            valid &= arraysHaveItems(tuple.getValueNode(), path + "." + name.getValue(), key);
          }
          if (type instanceof ScalarNode kind && kind.getValue().equals("array") && !items) {
            String message =
                "Un `type: array` de `"
                    + key
                    + "` necesita `items` con el tipo de sus elementos, p. ej. `items: {type:"
                    + " string}`: sin él Antigravity rechaza el schema";
            if (expect.published()) {
              warning(type, path + ".items", message);
            } else {
              error(type, path + ".items", message);
              valid = false;
            }
          }
        }
        case SequenceNode sequence -> {
          for (int i = 0; i < sequence.getValue().size(); i++) {
            valid &= arraysHaveItems(sequence.getValue().get(i), path + "[" + i + "]", key);
          }
        }
        default -> {}
      }
      return valid;
    }

    /** Un nodo del YAML como mapas, listas, textos, números, booleanos y {@code null}. */
    private static Object plain(Node node) {
      return switch (node) {
        case MappingNode mapping -> {
          Map<String, Object> map = new LinkedHashMap<>();
          for (NodeTuple tuple : mapping.getValue()) {
            if (tuple.getKeyNode() instanceof ScalarNode key) {
              map.put(key.getValue(), plain(tuple.getValueNode()));
            }
          }
          yield map;
        }
        case SequenceNode sequence ->
            sequence.getValue().stream().map(DefinitionParser.Reader::plain).toList();
        case ScalarNode scalar when Tag.NULL.equals(scalar.getTag()) -> null;
        case ScalarNode scalar when Tag.BOOL.equals(scalar.getTag()) ->
            Boolean.parseBoolean(scalar.getValue());
        case ScalarNode scalar when Tag.INT.equals(scalar.getTag()) ->
            new java.math.BigInteger(scalar.getValue().replace("_", ""));
        case ScalarNode scalar when Tag.FLOAT.equals(scalar.getTag()) ->
            new BigDecimal(scalar.getValue().replace("_", ""));
        case ScalarNode scalar -> scalar.getValue();
        default -> null;
      };
    }

    private String model(Entry entry, String path) {
      String model = text(entry, path);
      if (model != null && !MODEL.matcher(model).matches()) {
        error(
            entry.value(),
            path,
            "`"
                + model
                + "` no vale como modelo: escribe su nombre o su alias, p. ej. `claude-sonnet-4-5`"
                + " o `opus`");
        return null;
      }
      return model;
    }

    private String provider(Entry entry, String path) {
      String provider = text(entry, path);
      if (provider == null || provider.equals(AgentDefinition.CLAUDE_CODE)) {
        return AgentDefinition.CLAUDE_CODE;
      }
      if (PROVIDERS.contains(provider)) {
        return provider;
      }
      if (provider.equals(AgentDefinition.GEMINI)) {
        error(
            entry.value(),
            path,
            "Gemini CLI se ha retirado: usa `"
                + AgentDefinition.ANTIGRAVITY
                + "` (Antigravity CLI), que lo sustituye");
        // Las versiones publicadas antes de retirarlo se siguen leyendo: el motor no las lanza.
        return provider;
      }
      if (FUTURE_PROVIDERS.contains(provider)) {
        add(
            Severity.UNSUPPORTED,
            path,
            entry.value(),
            "El proveedor `"
                + provider
                + "` todavía no se ejecuta. Por ahora solo `"
                + AgentDefinition.CLAUDE_CODE
                + "`, `"
                + AgentDefinition.CODEX
                + "` y `"
                + AgentDefinition.ANTIGRAVITY
                + "`");
        return provider;
      }
      List<String> known = new ArrayList<>(List.of(AgentDefinition.CLAUDE_CODE));
      known.addAll(new java.util.TreeSet<>(PROVIDERS));
      known.addAll(new java.util.TreeSet<>(FUTURE_PROVIDERS));
      error(
          entry.value(),
          path,
          "Proveedor `"
              + provider
              + "` desconocido"
              + suggestion(provider, known)
              + ". Admite: "
              + String.join(", ", known));
      return null;
    }

    private List<String> tools(Entry entry, String path) {
      if (entry == null || isNull(entry.value())) {
        return null;
      }
      if (!(entry.value() instanceof SequenceNode sequence)) {
        error(entry.value(), path, "`tools` debe ser una lista, p. ej. `[Read, Grep, Edit]`");
        return null;
      }
      List<String> tools = new ArrayList<>();
      Set<String> seen = new HashSet<>();
      for (int i = 0; i < sequence.getValue().size(); i++) {
        Node node = sequence.getValue().get(i);
        String tool = scalarText(node, path + "[" + i + "]");
        if (tool == null) {
          continue;
        }
        if (!TOOL.matcher(tool).matches()) {
          error(
              node,
              path + "[" + i + "]",
              "`"
                  + tool
                  + "` no parece una herramienta de Claude Code, como `Edit` o `Bash(git:*)`");
          continue;
        }
        if (!seen.add(tool)) {
          warning(node, path + "[" + i + "]", "`" + tool + "` está repetida");
          continue;
        }
        tools.add(tool);
      }
      return tools;
    }

    private String permissionMode(Entry entry, String path) {
      String mode = text(entry, path + ".permissionMode");
      if (mode != null && !AgentPolicy.PERMISSION_MODES.contains(mode)) {
        error(
            entry.value(),
            path + ".permissionMode",
            "Modo de permisos `"
                + mode
                + "` no admitido"
                + suggestion(mode, AgentPolicy.PERMISSION_MODES)
                + ". Admite: "
                + String.join(", ", AgentPolicy.PERMISSION_MODES));
        return null;
      }
      return mode;
    }

    // ---- Fases --------------------------------------------------------------------------------

    /** Una fase leída, con sus nodos para situar los errores que dependen de otras fases. */
    private record StageAt(
        StageDefinition stage,
        String path,
        Node node,
        Map<String, Entry> fields,
        List<Node> dependencyNodes,
        List<ChildAt> children) {}

    /** Un hijo leído de una fase {@code parallel}, con sus nodos. */
    private record ChildAt(ChildDefinition child, String path, Map<String, Entry> fields) {}

    private List<StageAt> stages(Entry entry) {
      if (!(entry.value() instanceof SequenceNode sequence)) {
        error(
            entry.value(),
            "stages",
            "`stages` debe ser una lista de fases, cada una empezando por `- id: ...`");
        return null;
      }
      if (sequence.getValue().isEmpty()) {
        error(entry.value(), "stages", "El workflow no tiene fases: añade al menos una");
        return null;
      }
      List<StageAt> stages = new ArrayList<>();
      for (int i = 0; i < sequence.getValue().size(); i++) {
        StageAt stage = stage(sequence.getValue().get(i), "stages[" + i + "]");
        if (stage != null) {
          stages.add(stage);
        }
      }
      return stages;
    }

    private StageAt stage(Node node, String path) {
      Map<String, Entry> fields = mapping(node, path, STAGE_KEYS, FUTURE_STAGE_KEYS);
      if (fields == null) {
        return null;
      }
      Entry idEntry = fields.get("id");
      if (idEntry == null) {
        error(node, path + ".id", "A esta fase le falta `id`");
        return null;
      }
      String id = text(idEntry, path + ".id");
      if (id == null) {
        return null;
      }
      if (!NAME.matcher(id).matches()) {
        error(
            idEntry.value(),
            path + ".id",
            "`"
                + id
                + "` no vale como id de fase: usa minúsculas, números y guiones, empezando por una"
                + " letra");
        return null;
      }
      path = "stages." + id;

      StageType type = StageType.AGENT;
      Entry typeEntry = fields.get("type");
      if (typeEntry == null) {
        error(node, path + ".type", "A la fase `" + id + "` le falta `type`, p. ej. `type: agent`");
      } else {
        String value = text(typeEntry, path + ".type");
        if (value != null) {
          StageType known = StageType.ofYaml(value).orElse(null);
          if (known == null) {
            List<String> names = Arrays.stream(StageType.values()).map(StageType::yaml).toList();
            error(
                typeEntry.value(),
                path + ".type",
                "Tipo de fase `"
                    + value
                    + "` desconocido"
                    + suggestion(value, names)
                    + ". Admite: "
                    + String.join(", ", names));
          } else {
            type = known;
            if (!known.executable()) {
              add(
                  Severity.UNSUPPORTED,
                  path + ".type",
                  typeEntry.value(),
                  "El tipo `"
                      + value
                      + "` todavía no se ejecuta"
                      + (known.milestone() == null ? "" : ": llega en " + known.milestone()));
            }
          }
        }
      }

      if (type.executable()) {
        for (Map.Entry<String, String> future : FUTURE_STAGE_KEYS.entrySet()) {
          Entry used = fields.get(future.getKey());
          if (used != null) {
            add(
                Severity.UNSUPPORTED,
                path + "." + future.getKey(),
                used.key(),
                "`" + future.getKey() + "` todavía no se usa: llega en " + future.getValue());
          }
        }
      }

      List<Dependency> dependsOn = new ArrayList<>();
      List<Node> dependencyNodes = new ArrayList<>();
      Entry depsEntry = fields.get("dependsOn");
      if (depsEntry != null && !isNull(depsEntry.value())) {
        if (depsEntry.value() instanceof SequenceNode deps) {
          Set<String> seen = new HashSet<>();
          for (int i = 0; i < deps.getValue().size(); i++) {
            Node dep = deps.getValue().get(i);
            String value = scalarText(dep, path + ".dependsOn[" + i + "]");
            if (value == null) {
              continue;
            }
            boolean optional = value.endsWith("?");
            String target = optional ? value.substring(0, value.length() - 1) : value;
            if (!seen.add(target)) {
              warning(dep, path + ".dependsOn[" + i + "]", "`" + target + "` está repetida");
              continue;
            }
            dependsOn.add(new Dependency(target, optional));
            dependencyNodes.add(dep);
          }
        } else {
          error(
              depsEntry.value(),
              path + ".dependsOn",
              "`dependsOn` debe ser una lista, p. ej. `dependsOn: [plan]`");
        }
      }

      WorkspaceMode workspace = WorkspaceMode.INHERIT;
      Entry workspaceEntry = fields.get("workspace");
      if (workspaceEntry != null) {
        String value = text(workspaceEntry, path + ".workspace");
        List<String> modes =
            Arrays.stream(WorkspaceMode.values()).map(WorkspaceMode::yaml).toList();
        if (value != null && !modes.contains(value)) {
          error(
              workspaceEntry.value(),
              path + ".workspace",
              "`workspace: "
                  + value
                  + "` no se conoce"
                  + suggestion(value, modes)
                  + ". Admite: "
                  + String.join(", ", modes));
        } else if (WorkspaceMode.ISOLATED.yaml().equals(value)) {
          workspace = WorkspaceMode.ISOLATED;
        }
      }

      String command = command(fields, type, node, path);
      List<ChildAt> children = children(fields, type, node, path);
      String condition = condition(fields, type, node, path);
      List<VerificationCheck> checks = verification(fields, type, node, path);
      Approval approval = approval(fields, type, node, path);
      Retry retry = stageRetry(fields, type, path);
      Duration timeout = timeout(fields, type, path);
      String phase = phase(fields, path);
      String memory = memory(fields, type, path);
      PullRequestSpec pullRequest = pullRequest(fields, type, node, path);
      CiSpec ci = ci(fields, type, path);
      MergeSpec merge = merge(fields, type, path);
      JudgeSpec judge = judge(fields, type, path);
      JudgeSpec guide = guide(fields, type, path);
      if (judge != null && guide != null) {
        error(
            fields.get("guide").key(),
            path + ".guide",
            "Una fase `verification` lleva `judge` o `guide`, no los dos: ponlos en dos fases, p."
                + " ej. `juzgar` y `guia` detrás");
      } else if (judge == null) {
        judge = guide;
      }
      Entry schemaEntry = fields.get("outputSchema");
      Map<String, Object> outputSchema = null;
      String outputSchemaPath = null;
      if (schemaEntry != null && !isNull(schemaEntry.value())) {
        if (type != StageType.AGENT) {
          error(
              schemaEntry.key(),
              path + ".outputSchema",
              "`outputSchema` solo vale en fases `agent`"
                  + (type == StageType.PARALLEL
                      ? ": en una `parallel`, declara `output` en el agente de cada hijo"
                      : ""));
        } else if (schemaEntry.value() instanceof ScalarNode) {
          outputSchemaPath = schemaPath(schemaEntry, path + ".outputSchema");
        } else {
          outputSchema = output(schemaEntry, path + ".outputSchema", "outputSchema");
        }
      }
      StageDefinition stage =
          new StageDefinition(
              id,
              text(fields.get("name"), path + ".name"),
              type,
              text(fields.get("agent"), path + ".agent"),
              text(fields.get("prompt"), path + ".prompt"),
              dependsOn,
              workspace,
              text(fields.get("workspaceFrom"), path + ".workspaceFrom"),
              command,
              children.stream().map(ChildAt::child).toList(),
              condition,
              outputSchema,
              outputSchemaPath,
              checks,
              approval,
              retry,
              timeout,
              phase,
              memory,
              pullRequest,
              ci,
              merge,
              judge);
      return new StageAt(stage, path, node, fields, dependencyNodes, children);
    }

    /**
     * La ruta del {@code outputSchema} de una fase: un fichero del repositorio, que el runner lee
     * del worktree al arrancar la invocación. Aquí solo se comprueba que no salga del repositorio.
     */
    private String schemaPath(Entry entry, String path) {
      String value = text(entry, path);
      if (value == null) {
        return null;
      }
      if (!insideRepository(value)) {
        error(
            entry.value(),
            path,
            "`outputSchema: "
                + value
                + "` tiene que ser una ruta dentro del repositorio, p. ej."
                + " `schemas/spec.json`");
        return null;
      }
      return value;
    }

    /** Una ruta relativa que no sale del repositorio: ni absoluta ni con {@code ..}. */
    private static boolean insideRepository(String value) {
      List<String> segments = Arrays.asList(value.split("[/\\\\]", -1));
      return !value.isBlank()
          && !value.startsWith("/")
          && !value.contains("://")
          && !segments.contains("..")
          && !value.matches("^[A-Za-z]:.*");
    }

    /** Tipos de fase que dejan un worktree que comprobar con {@code artifacts} y {@code checks}. */
    private static final Set<StageType> VERIFIABLE =
        Set.of(StageType.AGENT, StageType.COMMAND, StageType.PARALLEL, StageType.VERIFICATION);

    /**
     * Lo que comprueba Skynet en el worktree de la fase cuando termina ({@code artifacts}, {@code
     * checks} y los globs de {@code scope}), como {@link VerificationCheck} en el orden en que se
     * ejecutan: primero los artefactos. Una fase {@code verification} no hace otra cosa.
     */
    private List<VerificationCheck> verification(
        Map<String, Entry> fields, StageType type, Node node, String path) {
      List<String> used =
          List.of("artifacts", "checks", "scope", "allowTestRemoval").stream()
              .filter(k -> fields.get(k) != null)
              .toList();
      if (!used.isEmpty() && !VERIFIABLE.contains(type)) {
        for (String key : used) {
          error(
              fields.get(key).key(),
              path + "." + key,
              "`"
                  + key
                  + "` solo vale en fases `agent`, `command`, `parallel` o `verification`:"
                  + " comprueba el worktree que dejan");
        }
        return List.of();
      }
      if (type == StageType.VERIFICATION) {
        for (String key : List.of("agent", "prompt", "command", "children", "outputSchema")) {
          Entry entry = fields.get(key);
          if (entry != null) {
            error(
                entry.key(),
                path + "." + key,
                "Una fase `verification` no ejecuta nada, solo comprueba el worktree que hereda:"
                    + " quita `"
                    + key
                    + "`");
          }
        }
      }
      List<String> artifacts = globs(fields.get("artifacts"), path + ".artifacts", "artifacts");
      List<String> scope = globs(fields.get("scope"), path + ".scope", "scope");
      List<VerificationCheck> checks = new ArrayList<>();
      if (!artifacts.isEmpty()) {
        checks.add(VerificationCheck.withPaths(VerificationCheck.ARTIFACTS, artifacts));
      }
      Entry checksEntry = fields.get("checks");
      boolean scopeChecked = false;
      if (checksEntry != null && !isNull(checksEntry.value())) {
        if (!(checksEntry.value() instanceof SequenceNode sequence)) {
          error(
              checksEntry.value(),
              path + ".checks",
              "`checks` debe ser una lista, p. ej. `checks: [tests, diff]`");
        } else {
          Set<String> seen = new HashSet<>();
          for (int i = 0; i < sequence.getValue().size(); i++) {
            Node item = sequence.getValue().get(i);
            String itemPath = path + ".checks[" + i + "]";
            VerificationCheck check = check(item, itemPath, scope);
            if (check == null) {
              continue;
            }
            String key = check.name() + ":" + check.command();
            if (!seen.add(key)) {
              warning(item, itemPath, "`" + check.name() + "` está repetido");
              continue;
            }
            scopeChecked |= check.name().equals(VerificationCheck.SCOPE);
            checks.add(check);
          }
        }
      }
      if (fields.get("scope") != null && !scopeChecked && !scope.isEmpty()) {
        warning(
            fields.get("scope").key(),
            path + ".scope",
            "`scope` no se comprueba: añade `scope` a `checks`");
      }
      if (type == StageType.VERIFICATION
          && checks.isEmpty()
          && used.isEmpty()
          && fields.get("judge") == null
          && fields.get("guide") == null) {
        error(
            node,
            path + ".checks",
            "A esta fase le falta qué comprobar: `artifacts` (ficheros que tienen que existir),"
                + " `checks`, p. ej. `checks: [tests, diff]`, un `judge` o una `guide`");
      }
      testsIntact(fields, checks, path);
      protectedPaths(fields, type, checks, scope, path);
      return checks;
    }

    /**
     * {@code tests} incluye {@code tests-intact} justo detrás (VA-A), salvo con {@code
     * allowTestRemoval: true}: una fase en verde porque el agente borró o saltó tests no pasa.
     */
    private void testsIntact(
        Map<String, Entry> fields, List<VerificationCheck> checks, String path) {
      Entry allowEntry = fields.get("allowTestRemoval");
      boolean allow = Boolean.TRUE.equals(bool(allowEntry, path + ".allowTestRemoval"));
      boolean explicit =
          checks.stream().anyMatch(c -> c.name().equals(VerificationCheck.TESTS_INTACT));
      if (allow && explicit) {
        error(
            allowEntry.key(),
            path + ".allowTestRemoval",
            "`allowTestRemoval: true` contradice el check `tests-intact`: quita uno de los dos");
        return;
      }
      int tests = -1;
      for (int i = 0; i < checks.size(); i++) {
        if (checks.get(i).name().equals(VerificationCheck.TESTS)) {
          tests = i;
        }
      }
      if (tests < 0) {
        if (allowEntry != null && allow) {
          warning(
              allowEntry.key(),
              path + ".allowTestRemoval",
              "`allowTestRemoval` no cambia nada sin el check `tests`");
        }
        return;
      }
      if (!allow && !explicit) {
        checks.add(tests + 1, VerificationCheck.named(VerificationCheck.TESTS_INTACT));
      }
    }

    /** Fases cuyo agente puede cambiar el worktree: las que llevan el check {@code protected}. */
    private static final Set<StageType> PROTECTABLE = Set.of(StageType.AGENT, StageType.PARALLEL);

    /**
     * Las rutas protegidas del workflow y de la fase (VA-A), como check {@code protected} al final
     * de una fase {@code agent} o {@code parallel}. Las del repositorio se suman al ejecutar.
     */
    private void protectedPaths(
        Map<String, Entry> fields,
        StageType type,
        List<VerificationCheck> checks,
        List<String> scope,
        String path) {
      Entry entry = fields.get("protected");
      List<String> own = globs(entry, path + ".protected", "protected");
      if (entry != null && !PROTECTABLE.contains(type)) {
        warning(
            entry.key(),
            path + ".protected",
            "`protected` solo vale en fases `agent` o `parallel`: las demás no tienen un agente que"
                + " cambie el worktree");
        return;
      }
      if (!PROTECTABLE.contains(type)) {
        return;
      }
      List<String> all = new ArrayList<>(workflowProtected);
      own.stream().filter(g -> !all.contains(g)).forEach(all::add);
      if (all.isEmpty()) {
        return;
      }
      for (String glob : all) {
        if (scope.stream().anyMatch(s -> overlaps(s, glob))) {
          warning(
              entry != null ? entry.key() : null,
              path + ".protected",
              "`"
                  + glob
                  + "` está en `scope` y en `protected`: gana `protected`, no se puede cambiar");
        }
      }
      checks.add(VerificationCheck.withPaths(VerificationCheck.PROTECTED, all));
    }

    /** Si un fichero de {@code glob} podría caer también en {@code scope}. */
    private static boolean overlaps(String scope, String glob) {
      String sample = glob.replace("**", "x/x").replace("*", "x").replace("?", "x");
      try {
        return java.nio.file.FileSystems.getDefault()
                .getPathMatcher("glob:" + scope)
                .matches(java.nio.file.Path.of(sample))
            || scope.equals(glob);
      } catch (RuntimeException e) {
        return scope.equals(glob);
      }
    }

    /** Un elemento de {@code checks}: un nombre del catálogo o {@code command: <comando>}. */
    private VerificationCheck check(Node item, String path, List<String> scope) {
      List<String> catalog = new ArrayList<>(VerificationCheck.NAMED);
      catalog.add("command: <comando>");
      if (item instanceof MappingNode mapping) {
        if (mapping.getValue().size() != 1
            || !(mapping.getValue().getFirst().getKeyNode() instanceof ScalarNode key)
            || !(key.getValue().equals(VerificationCheck.COMMAND)
                || key.getValue().equals(VerificationCheck.SPEC))) {
          error(
              item,
              path,
              "Un check con datos solo puede ser `command: <comando>` o `spec: <fichero>`. Admite: "
                  + String.join(", ", catalog));
          return null;
        }
        if (key.getValue().equals(VerificationCheck.SPEC)) {
          Node value = mapping.getValue().getFirst().getValueNode();
          String file = scalarText(value, path + ".spec");
          if (file == null) {
            return null;
          }
          if (file.isBlank() || file.startsWith("/") || file.contains("..") || file.contains("*")) {
            error(
                value,
                path + ".spec",
                "`spec` es un fichero del repositorio, sin `*`, `..` ni `/` delante, p. ej."
                    + " `spec: openspec/proposal.md`");
            return null;
          }
          return VerificationCheck.withPaths(VerificationCheck.SPEC, List.of(file.strip()));
        }
        Node value = mapping.getValue().getFirst().getValueNode();
        String command = scalarText(value, path + ".command");
        if (command == null) {
          return null;
        }
        if (VARIABLE.matcher(command).find()) {
          error(
              value,
              path + ".command",
              "Los comandos no admiten variables `{{...}}`: un dato de entrada podría colar otro"
                  + " comando. Escríbelo tal cual");
          return null;
        }
        return VerificationCheck.command(command);
      }
      String name = scalarText(item, path);
      if (name == null) {
        return null;
      }
      if (!VerificationCheck.NAMED.contains(name)) {
        error(
            item,
            path,
            "Check `"
                + name
                + "` desconocido"
                + suggestion(name, VerificationCheck.NAMED)
                + ". Admite: "
                + String.join(", ", catalog));
        return null;
      }
      if (name.equals(VerificationCheck.SCOPE)) {
        if (scope.isEmpty()) {
          error(
              item,
              path,
              "El check `scope` necesita la lista `scope` con los ficheros que se pueden cambiar,"
                  + " p. ej. `scope: [src/**, docs/**]`");
          return null;
        }
        return VerificationCheck.withPaths(name, scope);
      }
      if (name.equals(VerificationCheck.SPEC)) {
        return VerificationCheck.withPaths(name, List.of(VerificationCheck.DEFAULT_SPEC));
      }
      return VerificationCheck.named(name);
    }

    /** Una lista de globs relativos al repositorio ({@code artifacts}, {@code scope}). */
    /**
     * {@code workItemTypes} en la raíz (TW-A): los tipos de trabajo para los que sirve el workflow.
     * Sin él, sirve para cualquiera.
     */
    private List<WorkItemType> workItemTypes(Entry entry) {
      if (entry == null || isNull(entry.value())) {
        return List.of();
      }
      List<String> known = Arrays.stream(WorkItemType.values()).map(Enum::name).toList();
      if (!(entry.value() instanceof SequenceNode sequence)) {
        error(
            entry.value(),
            "workItemTypes",
            "`workItemTypes` debe ser una lista de tipos de trabajo, p. ej. `workItemTypes: [BUG,"
                + " INCIDENT]`. Admite: "
                + String.join(", ", known));
        return List.of();
      }
      List<WorkItemType> types = new ArrayList<>();
      for (int i = 0; i < sequence.getValue().size(); i++) {
        Node item = sequence.getValue().get(i);
        String path = "workItemTypes[" + i + "]";
        String value = scalarText(item, path);
        if (value == null) {
          continue;
        }
        if (!known.contains(value)) {
          error(
              item,
              path,
              "Tipo de trabajo `"
                  + value
                  + "` desconocido"
                  + suggestion(value, known)
                  + ". Admite: "
                  + String.join(", ", known));
          continue;
        }
        WorkItemType type = WorkItemType.valueOf(value);
        if (types.contains(type)) {
          warning(item, path, "`" + value + "` está repetido");
          continue;
        }
        types.add(type);
      }
      if (sequence.getValue().isEmpty()) {
        warning(
            entry.value(),
            "workItemTypes",
            "`workItemTypes` está vacía: el workflow sirve para cualquier tipo de trabajo; quítala"
                + " o di sus tipos");
      }
      return List.copyOf(types);
    }

    private List<String> globs(Entry entry, String path, String key) {
      if (entry == null || isNull(entry.value())) {
        return List.of();
      }
      if (!(entry.value() instanceof SequenceNode sequence)) {
        error(
            entry.value(),
            path,
            "`"
                + key
                + "` debe ser una lista de rutas, p. ej. `"
                + key
                + ": [openspec/proposal.md]`");
        return List.of();
      }
      List<String> globs = new ArrayList<>();
      for (int i = 0; i < sequence.getValue().size(); i++) {
        Node item = sequence.getValue().get(i);
        String glob = scalarText(item, path + "[" + i + "]");
        if (glob == null) {
          continue;
        }
        if (!insideRepository(glob)) {
          error(
              item,
              path + "[" + i + "]",
              "`" + glob + "` tiene que ser una ruta dentro del repositorio, p. ej. `docs/**`");
          continue;
        }
        if (globs.contains(glob)) {
          warning(item, path + "[" + i + "]", "`" + glob + "` está repetida");
          continue;
        }
        globs.add(glob);
      }
      return globs;
    }

    /**
     * El texto de {@code condition}, que se comprueba con las demás fases ({@link
     * #checkCondition}). Una fase {@code conditional} no hace otra cosa: necesita su condición y no
     * lleva agente ni prompt.
     */
    private String condition(Map<String, Entry> fields, StageType type, Node node, String path) {
      String condition = text(fields.get("condition"), path + ".condition");
      if (type != StageType.CONDITIONAL) {
        return condition;
      }
      for (String key : List.of("agent", "prompt")) {
        Entry used = fields.get(key);
        if (used != null) {
          error(
              used.key(),
              path + "." + key,
              "Una fase `conditional` no hace trabajo, solo evalúa su condición: quita `"
                  + key
                  + "`");
        }
      }
      if (fields.get("condition") == null) {
        error(
            node,
            path + ".condition",
            "A esta fase le falta `condition`, p. ej. `condition: review.hasBlockingFindings`");
      }
      return condition;
    }

    /**
     * Lo que pide una fase {@code human-approval}: la acción ({@code action}, obligatoria), el
     * riesgo ({@code risk}, por defecto {@code medium}) y la fase que corrige al pedir cambios
     * ({@code revise}, que se comprueba con las demás fases). Una puerta no hace trabajo: no lleva
     * agente ni prompt. En las demás fases, esas claves no valen.
     */
    private Approval approval(Map<String, Entry> fields, StageType type, Node node, String path) {
      List<String> keys = List.of("action", "risk", "revise", "autoApprove");
      if (type != StageType.HUMAN_APPROVAL) {
        for (String key : keys) {
          Entry used = fields.get(key);
          if (used != null && type.executable()) {
            error(
                used.key(),
                path + "." + key,
                "`"
                    + key
                    + "` solo vale en fases `type: human-approval`; esta es `"
                    + type.yaml()
                    + "`");
          }
        }
        return null;
      }
      for (String key : List.of("agent", "prompt")) {
        Entry used = fields.get(key);
        if (used != null) {
          error(
              used.key(),
              path + "." + key,
              "Una fase `human-approval` no ejecuta nada, espera a que alguien decida: quita `"
                  + key
                  + "`");
        }
      }
      String action = text(fields.get("action"), path + ".action");
      if (fields.get("action") == null) {
        error(
            node,
            path + ".action",
            "A esta fase le falta `action`, lo que se pide aprobar, p. ej. `action: Aprobar el"
                + " plan de {{workItem.key}}`");
      } else if (action != null && action.isBlank()) {
        error(fields.get("action").value(), path + ".action", "La acción está vacía");
      }
      Risk risk = Risk.MEDIUM;
      Entry riskEntry = fields.get("risk");
      if (riskEntry != null) {
        String value = text(riskEntry, path + ".risk");
        List<String> names = Arrays.stream(Risk.values()).map(Risk::yaml).toList();
        Risk known =
            Arrays.stream(Risk.values())
                .filter(r -> r.yaml().equals(value))
                .findFirst()
                .orElse(null);
        if (value != null && known == null) {
          error(
              riskEntry.value(),
              path + ".risk",
              "`risk: "
                  + value
                  + "` no se conoce"
                  + suggestion(value, names)
                  + ". Admite: "
                  + String.join(", ", names));
        } else if (known != null) {
          risk = known;
        }
      }
      return new Approval(
          action,
          risk,
          text(fields.get("revise"), path + ".revise"),
          autoApprove(fields.get("autoApprove"), path + ".autoApprove"));
    }

    /**
     * El {@code autoApprove} de una puerta (AU-C): {@code true} con los límites de siempre, o
     * {@code {maxRisk, maxLines}}. {@code false} o sin poner, la puerta pregunta siempre.
     */
    private StageDefinition.AutoApprove autoApprove(Entry entry, String at) {
      if (entry == null) {
        return null;
      }
      if (entry.value() instanceof ScalarNode scalar) {
        String value = scalar.getValue();
        if ("true".equals(value)) {
          return new StageDefinition.AutoApprove(
              StageDefinition.AutoApprove.DEFAULT_MAX_RISK,
              StageDefinition.AutoApprove.DEFAULT_MAX_LINES);
        }
        if ("false".equals(value)) {
          return null;
        }
        error(
            entry.value(),
            at,
            "`autoApprove` es `true` o `{maxRisk: 1, maxLines: 400}`: cuándo se aprueba sola la"
                + " puerta");
        return null;
      }
      Map<String, Entry> fields =
          mapping(entry.value(), at, Set.of("maxRisk", "maxLines"), Map.of());
      if (fields == null) {
        return null;
      }
      Integer maxRisk = integer(fields.get("maxRisk"), at + ".maxRisk", 0, 1);
      Integer maxLines = integer(fields.get("maxLines"), at + ".maxLines", 0, 5000);
      return new StageDefinition.AutoApprove(
          maxRisk == null ? StageDefinition.AutoApprove.DEFAULT_MAX_RISK : maxRisk,
          maxLines == null ? StageDefinition.AutoApprove.DEFAULT_MAX_LINES : maxLines);
    }

    /**
     * El {@code retry} de una fase: vale en las {@code agent} y {@code command}. En una {@code
     * parallel} va en cada hijo, que se reintenta solo; en las demás no hay nada que repetir.
     */
    private Retry stageRetry(Map<String, Entry> fields, StageType type, String path) {
      Entry entry = fields.get("retry");
      if (entry == null) {
        return null;
      }
      if (type == StageType.PARALLEL) {
        error(
            entry.key(),
            path + ".retry",
            "En una fase `parallel`, pon `retry` en cada hijo de `children`: se reintenta solo el"
                + " hijo que falla");
        return null;
      }
      if (type != StageType.AGENT && type != StageType.COMMAND) {
        if (type.executable()) {
          error(
              entry.key(),
              path + ".retry",
              "`retry` solo vale en fases `agent` y `command`; esta es `" + type.yaml() + "`");
        }
        return null;
      }
      return retry(entry, path + ".retry");
    }

    /**
     * El tiempo máximo de un intento de la fase: una duración de hasta una semana. No vale en una
     * {@code conditional}, que no espera a nada.
     */
    /** La macrofase de la fase, para los carriles del grafo; {@code null} si no la dice. */
    private String phase(Map<String, Entry> fields, String path) {
      Entry entry = fields.get("phase");
      if (entry == null || isNull(entry.value())) return null;
      String value = text(entry, path + ".phase");
      if (value == null) return null;
      if (!StageDefinition.PHASES.contains(value)) {
        error(
            entry.value(),
            path + ".phase",
            "`phase: "
                + value
                + "` no se conoce"
                + suggestion(value, StageDefinition.PHASES)
                + ". Admite: "
                + String.join(", ", StageDefinition.PHASES));
        return null;
      }
      return value;
    }

    /** {@code memory} de una fase {@code agent} o {@code parallel} (ME-C). */
    private String memory(Map<String, Entry> fields, StageType type, String path) {
      Entry entry = fields.get("memory");
      if (entry == null || isNull(entry.value())) return null;
      if (type != StageType.AGENT && type != StageType.PARALLEL) {
        error(
            entry.key(),
            path + ".memory",
            "`memory` solo vale en fases `agent` y `parallel`: las demás no tienen agente");
        return null;
      }
      String value = text(entry, path + ".memory");
      if (value == null) return null;
      if (!StageDefinition.MEMORY_MODES.contains(value)) {
        error(
            entry.value(),
            path + ".memory",
            "`memory: "
                + value
                + "` no se conoce"
                + suggestion(value, StageDefinition.MEMORY_MODES)
                + ". Admite: "
                + String.join(", ", StageDefinition.MEMORY_MODES));
        return null;
      }
      if (StageDefinition.MEMORY_CURATE.equals(value) && type != StageType.AGENT) {
        error(
            entry.value(),
            path + ".memory",
            "`memory: curate` solo vale en fases `agent`: el curador es un único agente");
        return null;
      }
      return value;
    }

    private Duration timeout(Map<String, Entry> fields, StageType type, String path) {
      Entry entry = fields.get("timeout");
      if (entry == null) {
        // Una fase github-check no espera a la CI para siempre (EN-B).
        return switch (type) {
          case GITHUB_CHECK -> CI_TIMEOUT;
          case GITHUB_MERGE -> MERGE_TIMEOUT;
          default -> null;
        };
      }
      if (type == StageType.CONDITIONAL) {
        error(
            entry.key(),
            path + ".timeout",
            "`timeout` no vale en una fase `conditional`: solo evalúa su condición");
        return null;
      }
      if (!type.executable()) {
        return null;
      }
      return duration(entry, path + ".timeout", MAX_TIMEOUT);
    }

    /**
     * Cuándo se reintenta: {@code maxAttempts} (obligatorio, intentos en total), {@code on} (por
     * qué fallos; por defecto los pasajeros) y {@code delay} (la primera espera; por defecto 30 s).
     */
    private Retry retry(Entry entry, String path) {
      if (entry == null) {
        return null;
      }
      Map<String, Entry> fields = mapping(entry.value(), path, RETRY_KEYS, Map.of());
      if (fields == null) {
        return null;
      }
      Integer maxAttempts = integer(fields.get("maxAttempts"), path + ".maxAttempts", 1, 5);
      if (fields.get("maxAttempts") == null) {
        error(
            entry.value(),
            path + ".maxAttempts",
            "A `retry` le falta `maxAttempts`, los intentos en total, p. ej. `maxAttempts: 3`");
      }
      List<AgentFailure> on = Retry.DEFAULT_ON;
      Entry onEntry = fields.get("on");
      if (onEntry != null) {
        on = failures(onEntry, path + ".on");
      }
      Duration delay = Retry.DEFAULT_DELAY;
      Entry delayEntry = fields.get("delay");
      if (delayEntry != null) {
        delay = duration(delayEntry, path + ".delay", Retry.MAX_DELAY);
      }
      if (maxAttempts == null || on == null || delay == null) {
        return null;
      }
      return new Retry(maxAttempts, on, delay);
    }

    /** Las categorías de fallo de {@code retry.on}: una lista no vacía, sin repetidas. */
    private List<AgentFailure> failures(Entry entry, String path) {
      List<String> names = Arrays.stream(AgentFailure.values()).map(AgentFailure::id).toList();
      if (!(entry.value() instanceof SequenceNode sequence) || sequence.getValue().isEmpty()) {
        error(
            entry.value(),
            path,
            "`on` debe ser una lista de fallos, p. ej. `on: [lost, error]`. Admite: "
                + String.join(", ", names));
        return null;
      }
      List<AgentFailure> failures = new ArrayList<>();
      boolean valid = true;
      for (int i = 0; i < sequence.getValue().size(); i++) {
        Node item = sequence.getValue().get(i);
        String value = scalarText(item, path + "[" + i + "]");
        if (value == null) {
          valid = false;
          continue;
        }
        AgentFailure failure = AgentFailure.fromId(value).orElse(null);
        if (failure == null) {
          error(
              item,
              path + "[" + i + "]",
              "Fallo `"
                  + value
                  + "` desconocido"
                  + suggestion(value, names)
                  + ". Admite: "
                  + String.join(", ", names));
          valid = false;
        } else if (failures.contains(failure)) {
          warning(item, path + "[" + i + "]", "`" + value + "` está repetido");
        } else {
          failures.add(failure);
        }
      }
      return valid ? failures : null;
    }

    /**
     * Una duración como {@code 30s}, {@code 2m} o {@code 1h}, de al menos 1 s y hasta {@code max}.
     */
    private Duration duration(Entry entry, String path, Duration max) {
      String value = scalarText(entry.value(), path);
      if (value == null) {
        return null;
      }
      Matcher matcher = Pattern.compile("([1-9][0-9]{0,5})([smh])").matcher(value.strip());
      if (!matcher.matches()) {
        error(
            entry.value(),
            path,
            "`"
                + value
                + "` no es una duración: usa segundos, minutos u horas, p. ej. `30s`, `2m`");
        return null;
      }
      long amount = Long.parseLong(matcher.group(1));
      Duration duration =
          switch (matcher.group(2)) {
            case "s" -> Duration.ofSeconds(amount);
            case "m" -> Duration.ofMinutes(amount);
            default -> Duration.ofHours(amount);
          };
      if (duration.compareTo(max) > 0) {
        error(entry.value(), path, "`" + path + "` no puede pasar de " + max.toHours() + " h");
        return null;
      }
      return duration;
    }

    /**
     * Los hijos de una fase {@code parallel}: obligatorios, cada uno con su agente, y sin agente,
     * prompt ni comando propios en la fase. En las demás fases, {@code children} no vale.
     */
    private List<ChildAt> children(
        Map<String, Entry> fields, StageType type, Node node, String path) {
      Entry entry = fields.get("children");
      if (type != StageType.PARALLEL) {
        if (entry != null && type.executable()) {
          error(
              entry.key(),
              path + ".children",
              "`children` solo vale en fases `type: parallel`; esta es `" + type.yaml() + "`");
        }
        return List.of();
      }
      for (String key : List.of("agent", "prompt")) {
        Entry used = fields.get(key);
        if (used != null) {
          error(
              used.key(),
              path + "." + key,
              "Una fase `parallel` no tiene agente propio: pon `"
                  + key
                  + "` en cada hijo de `children`");
        }
      }
      if (entry == null || isNull(entry.value())) {
        error(
            node,
            path + ".children",
            "A esta fase le falta `children`, los agentes que se ejecutan a la vez, p. ej."
                + " `children: [{agent: calidad}, {agent: seguridad}]`");
        return List.of();
      }
      if (!(entry.value() instanceof SequenceNode sequence) || sequence.getValue().isEmpty()) {
        error(
            entry.value(),
            path + ".children",
            "`children` debe ser una lista de hijos, cada uno empezando por `- agent: ...`");
        return List.of();
      }
      List<ChildAt> children = new ArrayList<>();
      Map<String, ChildAt> byId = new HashMap<>();
      for (int i = 0; i < sequence.getValue().size(); i++) {
        Node childNode = sequence.getValue().get(i);
        String childPath = path + ".children[" + i + "]";
        Map<String, Entry> childFields = mapping(childNode, childPath, CHILD_KEYS, Map.of());
        if (childFields == null) {
          continue;
        }
        Entry agentEntry = childFields.get("agent");
        if (agentEntry == null) {
          error(
              childNode,
              childPath + ".agent",
              "A este hijo le falta `agent`, el agente de `agents` que lo ejecuta");
          continue;
        }
        String agent = text(agentEntry, childPath + ".agent");
        if (agent == null) {
          continue;
        }
        Entry idEntry = childFields.get("id");
        String id = idEntry == null ? agent : text(idEntry, childPath + ".id");
        if (id == null) {
          continue;
        }
        if (!NAME.matcher(id).matches()) {
          error(
              idEntry == null ? agentEntry.value() : idEntry.value(),
              childPath + ".id",
              "`"
                  + id
                  + "` no vale como id de hijo: usa minúsculas, números y guiones, empezando por"
                  + " una letra");
          continue;
        }
        ChildAt child =
            new ChildAt(
                new ChildDefinition(
                    id,
                    agent,
                    text(childFields.get("prompt"), childPath + ".prompt"),
                    retry(childFields.get("retry"), childPath + ".retry")),
                childPath,
                childFields);
        ChildAt previous = byId.putIfAbsent(id, child);
        if (previous != null) {
          error(
              idEntry == null ? childNode : idEntry.value(),
              childPath + ".id",
              "Ya hay otro hijo `"
                  + id
                  + "` en esta fase: ponle a uno un `id` distinto, p. ej. `id: "
                  + id
                  + "-2`");
          continue;
        }
        children.add(child);
      }
      return children;
    }

    /**
     * El comando de una fase {@code command}: obligatorio, sin agente ni prompt, y sin variables
     * (un dato de entrada metido en un comando de shell podría ejecutar otra cosa). En las demás
     * fases, {@code command} no vale.
     */
    /**
     * Cómo fusiona la PR una fase {@code github-merge}: {@code method} y {@code deleteBranch}. En
     * las demás fases, esas claves no valen.
     */
    private MergeSpec merge(Map<String, Entry> fields, StageType type, String path) {
      if (type != StageType.GITHUB_MERGE) {
        for (String key : MERGE_KEYS) {
          Entry used = fields.get(key);
          if (used != null && type.executable()) {
            error(
                used.key(),
                path + "." + key,
                "`"
                    + key
                    + "` solo vale en fases `type: github-merge`; esta es `"
                    + type.yaml()
                    + "`");
          }
        }
        return null;
      }
      for (String key : List.of("agent", "prompt")) {
        Entry used = fields.get(key);
        if (used != null) {
          error(
              used.key(),
              path + "." + key,
              "Una fase `github-merge` fusiona la PR, no lanza un agente: quita `" + key + "`");
        }
      }
      String method = text(fields.get("method"), path + ".method");
      if (method != null && !MergeSpec.METHODS.contains(method)) {
        error(
            fields.get("method").value(),
            path + ".method",
            "`method: "
                + method
                + "` no se conoce"
                + suggestion(method, MergeSpec.METHODS)
                + ". Admite: "
                + String.join(", ", MergeSpec.METHODS));
        method = null;
      }
      Object deleteBranch = bool(fields.get("deleteBranch"), path + ".deleteBranch");
      return new MergeSpec(method, !Boolean.FALSE.equals(deleteBranch));
    }

    /**
     * Cómo espera la CI una fase {@code github-check}: a qué checks ({@code required}), qué hace si
     * no hay ninguno ({@code ifNoChecks}) y quién la corrige ({@code fix}, que se comprueba con las
     * demás fases) y cuántas veces ({@code maxRounds}). En las demás fases, esas claves no valen.
     */
    private CiSpec ci(Map<String, Entry> fields, StageType type, String path) {
      if (type != StageType.GITHUB_CHECK) {
        for (String key : CI_KEYS) {
          Entry used = fields.get(key);
          boolean judged =
              type == StageType.VERIFICATION
                  && (fields.get("judge") != null || fields.get("guide") != null)
                  && List.of("fix", "maxRounds").contains(key);
          if (used != null && type.executable() && !judged) {
            error(
                used.key(),
                path + "." + key,
                "`"
                    + key
                    + "` solo vale en fases `type: github-check`"
                    + (type == StageType.VERIFICATION && List.of("fix", "maxRounds").contains(key)
                        ? " o en una `verification` con `judge` o `guide`"
                        : "")
                    + "; esta es `"
                    + type.yaml()
                    + "`");
          }
        }
        return null;
      }
      for (String key : List.of("agent", "prompt")) {
        Entry used = fields.get(key);
        if (used != null) {
          error(
              used.key(),
              path + "." + key,
              "Una fase `github-check` espera la CI de la PR, no lanza un agente: quita `"
                  + key
                  + "`. El agente que corrige va en `fix`");
        }
      }
      List<String> required = new ArrayList<>();
      Entry requiredEntry = fields.get("required");
      if (requiredEntry != null && !isNull(requiredEntry.value())) {
        if (requiredEntry.value() instanceof SequenceNode sequence) {
          for (int i = 0; i < sequence.getValue().size(); i++) {
            String name = scalarText(sequence.getValue().get(i), path + ".required[" + i + "]");
            if (name != null && (name.isBlank() || name.length() > 200)) {
              error(
                  sequence.getValue().get(i),
                  path + ".required[" + i + "]",
                  "El nombre de un check tiene entre 1 y 200 caracteres");
            } else if (name != null && !required.contains(name)) {
              required.add(name);
            }
          }
        } else {
          error(
              requiredEntry.value(),
              path + ".required",
              "`required` debe ser una lista de checks, p. ej. `required: [test]`");
        }
      }
      String ifNoChecks = text(fields.get("ifNoChecks"), path + ".ifNoChecks");
      if (ifNoChecks != null && !List.of(CiSpec.PASS, CiSpec.FAIL).contains(ifNoChecks)) {
        error(
            fields.get("ifNoChecks").value(),
            path + ".ifNoChecks",
            "`ifNoChecks: " + ifNoChecks + "` no se conoce. Admite: pass, fail");
        ifNoChecks = null;
      }
      String fix = text(fields.get("fix"), path + ".fix");
      Integer maxRounds = integer(fields.get("maxRounds"), path + ".maxRounds", 1, 5);
      if (fields.get("maxRounds") != null && fix == null) {
        error(
            fields.get("maxRounds").key(),
            path + ".maxRounds",
            "`maxRounds` son las rondas de corrección: sin `fix` no hay ninguna");
      }
      return new CiSpec(
          required, ifNoChecks, fix, maxRounds == null ? CiSpec.DEFAULT_MAX_ROUNDS : maxRounds);
    }

    /**
     * El bloque {@code judge} de una fase {@code verification} (VA-B), con {@code fix} y {@code
     * maxRounds} de la fase: quién juzga y con qué lente, con qué rúbrica, con qué umbral y quién
     * corrige si suspende. Que los agentes existan y {@code fix} se comprueba con las demás fases.
     */
    private JudgeSpec judge(Map<String, Entry> fields, StageType type, String path) {
      Entry entry = fields.get("judge");
      if (entry == null) {
        return null;
      }
      String at = path + ".judge";
      if (type != StageType.VERIFICATION) {
        if (type.executable()) {
          error(
              entry.key(),
              at,
              "`judge` solo vale en fases `type: verification`; esta es `" + type.yaml() + "`");
        }
        return null;
      }
      Map<String, Entry> judge = mapping(entry.value(), at, JUDGE_KEYS, Map.of());
      if (judge == null) {
        return null;
      }
      List<JudgeSpec.Judge> agents = judgeAgents(judge.get("agents"), entry, at);
      String rubricFile = null;
      Entry fileEntry = judge.get("rubricFile");
      if (fileEntry != null) {
        rubricFile = text(fileEntry, at + ".rubricFile");
        if (rubricFile != null && !insideRepository(rubricFile)) {
          error(
              fileEntry.value(),
              at + ".rubricFile",
              "`rubricFile: "
                  + rubricFile
                  + "` tiene que ser una ruta dentro del repositorio, p. ej."
                  + " `.skynet/rubricas/backend.md`");
          rubricFile = null;
        }
      }
      List<JudgeSpec.Criterion> rubric = rubric(judge.get("rubric"), at + ".rubric");
      if (fileEntry != null && judge.get("rubric") != null) {
        error(
            fileEntry.key(),
            at + ".rubricFile",
            "La rúbrica va en `rubric` o en `rubricFile`, no en los dos: quita uno");
        rubricFile = null;
      }
      BigDecimal threshold =
          decimal(judge.get("threshold"), at + ".threshold", BigDecimal.ONE, new BigDecimal(5));
      String fix = text(fields.get("fix"), path + ".fix");
      Integer maxRounds = integer(fields.get("maxRounds"), path + ".maxRounds", 1, 5);
      if (fields.get("maxRounds") != null && fix == null) {
        error(
            fields.get("maxRounds").key(),
            path + ".maxRounds",
            "`maxRounds` son las rondas de corrección: sin `fix` no hay ninguna");
      }
      Integer refute = integer(judge.get("refute"), at + ".refute", 0, JudgeSpec.MAX_REFUTE);
      String refuteAgent = text(judge.get("refuteAgent"), at + ".refuteAgent");
      if (refuteAgent != null && (refute == null || refute == 0)) {
        warning(
            judge.get("refuteAgent").key(),
            at + ".refuteAgent",
            "`refuteAgent` no se usa sin `refute`: pon cuántos escépticos, p. ej. `refute: 2`");
      }
      Integer minRisk = integer(judge.get("minRisk"), at + ".minRisk", 0, 2);
      Integer refuteMinRisk = integer(judge.get("refuteMinRisk"), at + ".refuteMinRisk", 0, 2);
      if (refuteMinRisk != null && (refute == null || refute == 0)) {
        warning(
            judge.get("refuteMinRisk").key(),
            at + ".refuteMinRisk",
            "`refuteMinRisk` no se usa sin `refute`: pon cuántos escépticos, p. ej. `refute: 2`");
      }
      return new JudgeSpec(
          agents,
          rubric,
          rubricFile,
          threshold,
          fix,
          maxRounds == null ? JudgeSpec.DEFAULT_MAX_ROUNDS : maxRounds,
          refute == null ? 0 : refute,
          refuteAgent,
          null,
          minRisk == null ? 0 : minRisk,
          refuteMinRisk == null ? 0 : refuteMinRisk);
    }

    /**
     * El bloque {@code guide} de una fase {@code verification} (VA-D), con {@code fix} y {@code
     * maxRounds} de la fase: qué guía ejecuta (globs), con qué agente, qué secciones se salta y qué
     * pasa si el cambio no trae guía. Se lleva como un juez de un solo agente, con sus rondas.
     */
    private JudgeSpec guide(Map<String, Entry> fields, StageType type, String path) {
      Entry entry = fields.get("guide");
      if (entry == null) {
        return null;
      }
      String at = path + ".guide";
      if (type != StageType.VERIFICATION) {
        if (type.executable()) {
          error(
              entry.key(),
              at,
              "`guide` solo vale en fases `type: verification`; esta es `" + type.yaml() + "`");
        }
        return null;
      }
      Map<String, Entry> guide = mapping(entry.value(), at, GUIDE_KEYS, Map.of());
      if (guide == null) {
        return null;
      }
      List<String> paths = new ArrayList<>();
      Entry pathEntry = guide.get("path");
      if (pathEntry == null || isNull(pathEntry.value())) {
        error(
            entry.key(),
            at + ".path",
            "A la guía le falta `path`: dónde están, p. ej. `path: \"docs/tests/probar-*.md\"`");
      } else if (pathEntry.value() instanceof SequenceNode) {
        paths.addAll(globs(pathEntry, at + ".path", "path"));
      } else {
        String one = text(pathEntry, at + ".path");
        if (one != null && insideRepository(one)) {
          paths.add(one);
        } else if (one != null) {
          error(
              pathEntry.value(),
              at + ".path",
              "`"
                  + one
                  + "` tiene que ser una ruta dentro del repositorio, p. ej. `docs/tests/*.md`");
        }
      }
      String agent = text(guide.get("agent"), at + ".agent");
      if (agent == null && guide.get("agent") == null) {
        error(
            entry.key(),
            at + ".agent",
            "A la guía le falta `agent`: el agente que la ejecuta, p. ej. `agent: probador`");
      }
      List<String> skip = new ArrayList<>();
      Entry skipEntry = guide.get("skip");
      if (skipEntry != null && !isNull(skipEntry.value())) {
        if (skipEntry.value() instanceof SequenceNode sequence) {
          for (int i = 0; i < sequence.getValue().size(); i++) {
            String one = scalarText(sequence.getValue().get(i), at + ".skip[" + i + "]");
            if (one != null && !one.isBlank()) {
              skip.add(one.strip());
            }
          }
        } else {
          error(
              skipEntry.value(),
              at + ".skip",
              "`skip` debe ser una lista de títulos de sección, p. ej. `skip: [\"## 4.\"]`");
        }
      }
      String ifMissing = text(guide.get("ifMissing"), at + ".ifMissing");
      if (ifMissing != null && !List.of("fail", "skip").contains(ifMissing)) {
        error(
            guide.get("ifMissing").value(),
            at + ".ifMissing",
            "`ifMissing: " + ifMissing + "` no se conoce. Admite: fail, skip");
      }
      String fix = text(fields.get("fix"), path + ".fix");
      Integer maxRounds = integer(fields.get("maxRounds"), path + ".maxRounds", 1, 5);
      if (fields.get("maxRounds") != null && fix == null) {
        error(
            fields.get("maxRounds").key(),
            path + ".maxRounds",
            "`maxRounds` son las rondas de corrección: sin `fix` no hay ninguna");
      }
      return new JudgeSpec(
          agent == null ? List.of() : List.of(new JudgeSpec.Judge(agent, null)),
          List.of(),
          null,
          null,
          fix,
          maxRounds == null ? JudgeSpec.DEFAULT_MAX_ROUNDS : maxRounds,
          0,
          null,
          new JudgeSpec.GuideSpec(paths, agent, skip, "skip".equals(ifMissing)));
    }

    /** Los jueces de {@code judge.agents}: un nombre de agente o {@code {agent, lens}}. */
    private List<JudgeSpec.Judge> judgeAgents(Entry entry, Entry judge, String at) {
      List<JudgeSpec.Judge> agents = new ArrayList<>();
      if (entry == null || isNull(entry.value())) {
        error(
            judge.key(),
            at + ".agents",
            "Al juez le faltan sus agentes: `agents: [juez-calidad]`, con agentes de `agents`");
        return agents;
      }
      if (!(entry.value() instanceof SequenceNode sequence)) {
        error(
            entry.value(),
            at + ".agents",
            "`agents` debe ser una lista, p. ej. `agents: [juez-calidad, juez-seguridad]`");
        return agents;
      }
      Set<String> seen = new HashSet<>();
      for (int i = 0; i < sequence.getValue().size(); i++) {
        Node item = sequence.getValue().get(i);
        String itemPath = at + ".agents[" + i + "]";
        String name;
        String lens = null;
        if (item instanceof MappingNode) {
          Map<String, Entry> judgeFields = mapping(item, itemPath, JUDGE_AGENT_KEYS, Map.of());
          if (judgeFields == null) {
            continue;
          }
          if (judgeFields.get("agent") == null) {
            error(item, itemPath + ".agent", "A este juez le falta `agent`");
            continue;
          }
          name = text(judgeFields.get("agent"), itemPath + ".agent");
          lens = text(judgeFields.get("lens"), itemPath + ".lens");
          if (lens != null && !JudgeSpec.LENSES.contains(lens)) {
            error(
                judgeFields.get("lens").value(),
                itemPath + ".lens",
                "`lens: "
                    + lens
                    + "` no se conoce"
                    + suggestion(lens, JudgeSpec.LENSES)
                    + ". Admite: "
                    + String.join(", ", JudgeSpec.LENSES));
            lens = null;
          }
        } else {
          name = scalarText(item, itemPath);
        }
        if (name == null) {
          continue;
        }
        if (!seen.add(name)) {
          error(
              item,
              itemPath,
              "`" + name + "` ya es juez de esta fase: cada agente juzga una vez por ronda");
          continue;
        }
        if (agents.size() == JudgeSpec.MAX_JUDGES) {
          error(
              item,
              itemPath,
              "Como mucho " + JudgeSpec.MAX_JUDGES + " jueces por fase: quita `" + name + "`");
          continue;
        }
        agents.add(new JudgeSpec.Judge(name, lens));
      }
      if (agents.isEmpty() && sequence.getValue().isEmpty()) {
        error(entry.value(), at + ".agents", "`agents` está vacía: pon al menos un juez");
      }
      return agents;
    }

    /** Los criterios de {@code judge.rubric}: {@code {id, text, weight, required}}. */
    private List<JudgeSpec.Criterion> rubric(Entry entry, String at) {
      List<JudgeSpec.Criterion> criteria = new ArrayList<>();
      if (entry == null || isNull(entry.value())) {
        return criteria;
      }
      if (!(entry.value() instanceof SequenceNode sequence) || sequence.getValue().isEmpty()) {
        error(
            entry.value(),
            at,
            "`rubric` debe ser una lista de criterios, p. ej. `- {id: resuelve, text: \"Resuelve"
                + " la tarea\", weight: 3, required: true}`");
        return criteria;
      }
      Set<String> seen = new HashSet<>();
      for (int i = 0; i < sequence.getValue().size(); i++) {
        Node item = sequence.getValue().get(i);
        String itemPath = at + "[" + i + "]";
        Map<String, Entry> fields = mapping(item, itemPath, CRITERION_KEYS, Map.of());
        if (fields == null) {
          continue;
        }
        if (fields.get("id") == null || fields.get("text") == null) {
          error(
              item,
              itemPath,
              "A este criterio le falta "
                  + (fields.get("id") == null ? "`id`" : "`text`")
                  + ": `{id: tests, text: \"Los tests cubren el cambio\"}`");
          continue;
        }
        String id = text(fields.get("id"), itemPath + ".id");
        String text = text(fields.get("text"), itemPath + ".text");
        Integer weight = integer(fields.get("weight"), itemPath + ".weight", 1, 10);
        Object required = bool(fields.get("required"), itemPath + ".required");
        if (id == null || text == null) {
          continue;
        }
        if (!CRITERION_ID.matcher(id).matches()) {
          error(
              fields.get("id").value(),
              itemPath + ".id",
              "`"
                  + id
                  + "` no vale como id de criterio: usa minúsculas, números, - y _ empezando por"
                  + " una letra");
          continue;
        }
        if (!seen.add(id)) {
          error(
              fields.get("id").value(), itemPath + ".id", "El criterio `" + id + "` está repetido");
          continue;
        }
        criteria.add(
            new JudgeSpec.Criterion(
                id, text, weight == null ? 1 : weight, Boolean.TRUE.equals(required)));
      }
      return criteria;
    }

    /**
     * El bloque {@code pullRequest} de una fase {@code github-pr}: título, texto, rama de destino,
     * borrador y etiquetas. Sin bloque, la PR se abre con lo predeterminado.
     */
    private PullRequestSpec pullRequest(
        Map<String, Entry> fields, StageType type, Node node, String path) {
      Entry entry = fields.get("pullRequest");
      if (type != StageType.GITHUB_PR) {
        if (entry != null && type.executable()) {
          error(
              entry.key(),
              path + ".pullRequest",
              "`pullRequest` solo vale en fases `type: github-pr`; esta es `" + type.yaml() + "`");
        }
        return null;
      }
      for (String key : List.of("agent", "prompt")) {
        Entry used = fields.get(key);
        if (used != null) {
          error(
              used.key(),
              path + "." + key,
              "Una fase `github-pr` sube la rama y abre la PR, no lanza un agente: quita `"
                  + key
                  + "`");
        }
      }
      if (entry == null || isNull(entry.value())) {
        return PullRequestSpec.DEFAULT;
      }
      String at = path + ".pullRequest";
      Map<String, Entry> pr = mapping(entry.value(), at, PULL_REQUEST_KEYS, Map.of());
      if (pr == null) {
        return PullRequestSpec.DEFAULT;
      }
      String base = text(pr.get("base"), at + ".base");
      if (base != null && !dev.skynet.protocol.SafeIds.isBranch(base)) {
        error(
            pr.get("base").value(), at + ".base", "`" + base + "` no es un nombre de rama válido");
        base = null;
      }
      if (base != null && VARIABLE.matcher(base).find()) {
        error(pr.get("base").value(), at + ".base", "La rama de destino no admite variables");
        base = null;
      }
      List<String> labels = new ArrayList<>();
      Entry labelsEntry = pr.get("labels");
      if (labelsEntry != null && !isNull(labelsEntry.value())) {
        if (labelsEntry.value() instanceof SequenceNode sequence) {
          for (int i = 0; i < sequence.getValue().size(); i++) {
            String label = scalarText(sequence.getValue().get(i), at + ".labels[" + i + "]");
            if (label != null && label.length() > 50) {
              error(
                  sequence.getValue().get(i),
                  at + ".labels[" + i + "]",
                  "Una etiqueta de GitHub tiene como mucho 50 caracteres");
            } else if (label != null && !labels.contains(label)) {
              labels.add(label);
            }
          }
        } else {
          error(
              labelsEntry.value(),
              at + ".labels",
              "`labels` debe ser una lista, p. ej. `labels: [skynet]`");
        }
      }
      return new PullRequestSpec(
          text(pr.get("title"), at + ".title"),
          text(pr.get("body"), at + ".body"),
          base,
          Boolean.TRUE.equals(bool(pr.get("draft"), at + ".draft")),
          labels);
    }

    private String command(Map<String, Entry> fields, StageType type, Node node, String path) {
      Entry entry = fields.get("command");
      if (type != StageType.COMMAND) {
        if (entry != null && type.executable()) {
          error(
              entry.key(),
              path + ".command",
              "`command` solo vale en fases `type: command`; esta es `" + type.yaml() + "`");
        }
        return null;
      }
      for (String key : List.of("agent", "prompt")) {
        Entry used = fields.get(key);
        if (used != null) {
          error(
              used.key(),
              path + "." + key,
              "Una fase `command` ejecuta un comando, no un agente: quita `" + key + "`");
        }
      }
      if (entry == null || isNull(entry.value())) {
        error(
            node,
            path + ".command",
            "A esta fase le falta `command`, el comando que se ejecuta en el worktree, p. ej."
                + " `command: ./gradlew test`");
        return null;
      }
      String command = text(entry, path + ".command");
      if (command == null) {
        return null;
      }
      if (command.isBlank()) {
        error(entry.value(), path + ".command", "El comando está vacío");
        return null;
      }
      if (VARIABLE.matcher(command).find()) {
        error(
            entry.value(),
            path + ".command",
            "Los comandos no admiten variables `{{...}}`: un dato de entrada podría colar otro"
                + " comando. Escríbelo tal cual");
      }
      return command;
    }

    /** Lo que relaciona las fases entre sí y con los agentes y los datos. */
    private void checkStages(
        List<StageAt> stages, List<InputDefinition> inputs, List<AgentDefinition> agents) {
      Map<String, StageAt> byId = new LinkedHashMap<>();
      for (StageAt stage : stages) {
        StageAt previous = byId.putIfAbsent(stage.stage().id(), stage);
        if (previous != null) {
          error(
              stage.fields().get("id").value(),
              stage.path() + ".id",
              "Ya hay otra fase con id `"
                  + stage.stage().id()
                  + "` (línea "
                  + line(previous.node())
                  + ")");
        }
      }
      Map<String, AgentDefinition> agentsByName = new HashMap<>();
      agents.forEach(a -> agentsByName.put(a.name(), a));
      Set<String> inputNames =
          inputs.stream().map(InputDefinition::name).collect(Collectors.toSet());
      Set<String> usedAgents = new HashSet<>();
      Stages scope = new Stages(byId, agentsByName, inputs);

      for (StageAt at : stages) {
        StageDefinition stage = at.stage();
        for (int i = 0; i < stage.dependsOn().size(); i++) {
          Dependency dep = stage.dependsOn().get(i);
          Node node = at.dependencyNodes().get(i);
          String path = at.path() + ".dependsOn[" + i + "]";
          if (dep.stage().equals(stage.id())) {
            error(node, path, "La fase `" + stage.id() + "` no puede depender de sí misma");
          } else if (!byId.containsKey(dep.stage())) {
            error(
                node,
                path,
                "No hay ninguna fase `"
                    + dep.stage()
                    + "`"
                    + suggestion(dep.stage(), byId.keySet()));
          }
        }
        if (stage.type() == StageType.COMMAND) {
          checkWorkspace(at, byId);
          continue;
        }
        if (stage.type() == StageType.VERIFICATION) {
          boolean inherits =
              stage.workspaceFrom() != null
                  || stage.dependsOn().stream()
                      .anyMatch(
                          d ->
                              byId.containsKey(d.stage())
                                  && byId.get(d.stage()).stage().type().hasWorkspace());
          if (stage.workspace() == WorkspaceMode.ISOLATED) {
            error(
                at.fields().get("workspace").value(),
                at.path() + ".workspace",
                "Una fase `verification` comprueba el worktree que hereda: quita `workspace:"
                    + " isolated-worktree`");
          } else if (!inherits) {
            error(
                at.node(),
                at.path() + ".dependsOn",
                "Una fase `verification` comprueba el worktree de la fase de la que depende:"
                    + " ponla en `dependsOn` detrás de una fase `agent`, `command` o `parallel`");
          }
          if (stage.judge() != null) {
            stage.judge().agents().forEach(j -> usedAgents.add(j.agent()));
            if (stage.judge().refuteAgent() != null) {
              usedAgents.add(stage.judge().refuteAgent());
            }
            checkJudge(at, byId, agentsByName);
          }
          checkWorkspace(at, byId);
          continue;
        }
        if (stage.type() == StageType.HUMAN_APPROVAL) {
          checkApproval(at, byId, inputNames, scope);
          checkWorkspace(at, byId);
          continue;
        }
        if (stage.type() == StageType.GITHUB_CHECK) {
          checkCi(at, byId);
          continue;
        }
        if (stage.type() == StageType.GITHUB_MERGE) {
          boolean afterPullRequest =
              ancestors(stage.id(), byId).stream()
                  .anyMatch(a -> byId.get(a).stage().type() == StageType.GITHUB_PR);
          if (!afterPullRequest) {
            error(
                at.node(),
                at.path() + ".dependsOn",
                "Una fase `github-merge` fusiona la PR de la ejecución: ponla en `dependsOn`"
                    + " detrás de una fase `github-pr` (mejor, detrás de su `github-check` y de una"
                    + " `human-approval`)");
          }
          continue;
        }
        if (stage.type() == StageType.GITHUB_PR) {
          boolean inherits =
              stage.workspaceFrom() != null
                  || stage.dependsOn().stream()
                      .anyMatch(
                          d ->
                              byId.containsKey(d.stage())
                                  && byId.get(d.stage()).stage().type().hasWorkspace());
          if (stage.workspace() == WorkspaceMode.ISOLATED) {
            error(
                at.fields().get("workspace").value(),
                at.path() + ".workspace",
                "Una fase `github-pr` sube el worktree que hereda: quita `workspace:"
                    + " isolated-worktree`");
          } else if (!inherits) {
            error(
                at.node(),
                at.path() + ".dependsOn",
                "Una fase `github-pr` sube el worktree de la fase de la que depende: ponla en"
                    + " `dependsOn` detrás de una fase `agent`, `command` o `parallel`");
          }
          Entry pr = at.fields().get("pullRequest");
          if (pr != null && pr.value() instanceof MappingNode mapping) {
            for (NodeTuple tuple : mapping.getValue()) {
              if (tuple.getKeyNode() instanceof ScalarNode key
                  && List.of("title", "body").contains(key.getValue())) {
                checkVariables(
                    tuple.getValueNode(),
                    at.path() + ".pullRequest." + key.getValue(),
                    inputNames,
                    scope,
                    List.of(stage.id()));
              }
            }
          }
          checkWorkspace(at, byId);
          continue;
        }
        if (stage.type() == StageType.PARALLEL) {
          for (ChildAt child : at.children()) {
            String name = child.child().agent();
            usedAgents.add(name);
            AgentDefinition agent = agentsByName.get(name);
            if (agent == null) {
              error(
                  child.fields().get("agent").value(),
                  child.path() + ".agent",
                  "No hay ningún agente `"
                      + name
                      + "` en `agents`"
                      + suggestion(name, agentsByName.keySet()));
            } else if (child.child().prompt() == null && agent.prompt() == null) {
              error(
                  child.fields().get("agent").value(),
                  child.path() + ".prompt",
                  "El hijo `"
                      + child.child().id()
                      + "` no tiene prompt: escríbelo en el hijo o en el agente `"
                      + name
                      + "`");
            }
            if (child.child().prompt() != null) {
              checkVariables(
                  child.fields().get("prompt").value(),
                  child.path() + ".prompt",
                  inputNames,
                  scope,
                  List.of(stage.id()));
            }
          }
          checkWorkspace(at, byId);
          continue;
        }
        if (stage.type() != StageType.AGENT) {
          continue;
        }
        AgentDefinition agent = null;
        if (stage.agent() != null) {
          usedAgents.add(stage.agent());
          agent = agentsByName.get(stage.agent());
          if (agent == null) {
            error(
                at.fields().get("agent").value(),
                at.path() + ".agent",
                "No hay ningún agente `"
                    + stage.agent()
                    + "` en `agents`"
                    + suggestion(stage.agent(), agentsByName.keySet()));
          }
        }
        if (stage.prompt() != null) {
          checkVariables(
              at.fields().get("prompt").value(),
              at.path() + ".prompt",
              inputNames,
              scope,
              List.of(stage.id()));
        } else if (agent != null && agent.prompt() == null) {
          error(
              at.node(),
              at.path() + ".prompt",
              "La fase `"
                  + stage.id()
                  + "` no tiene prompt: escríbelo en la fase o en el agente `"
                  + agent.name()
                  + "`");
        } else if (agent == null && stage.agent() == null) {
          error(
              at.node(),
              at.path() + ".prompt",
              "La fase `" + stage.id() + "` necesita un `prompt` o un `agent` que lo tenga");
        }
        checkWorkspace(at, byId);
      }

      for (AgentDefinition agent : agents) {
        if (agent.prompt() != null) {
          Node prompt = promptNode(agent.name());
          if (prompt != null) {
            checkVariables(
                prompt,
                "agents." + agent.name() + ".prompt",
                inputNames,
                scope,
                promptReaders(agent.name(), stages));
          }
        }
        if (!usedAgents.contains(agent.name())) {
          warning(
              agentNode(agent.name()),
              "agents." + agent.name(),
              "Ninguna fase usa el agente `" + agent.name() + "`");
        }
      }
      checkCycles(stages, byId);
      for (StageAt at : stages) {
        if (at.stage().condition() != null && at.stage().type().executable()) {
          checkCondition(at, byId, agentsByName, inputs);
        }
      }
    }

    /**
     * Comprueba una puerta de aprobación: las variables de su acción, como las de un prompt de la
     * fase, y que {@code revise} sea una fase {@code agent} de la que depende (directa o
     * indirectamente).
     */
    private void checkApproval(
        StageAt at, Map<String, StageAt> byId, Set<String> inputNames, Stages scope) {
      StageDefinition stage = at.stage();
      Entry action = at.fields().get("action");
      if (action != null) {
        checkVariables(
            action.value(), at.path() + ".action", inputNames, scope, List.of(stage.id()));
      }
      Entry reviseEntry = at.fields().get("revise");
      String revise = stage.approval().revise();
      if (reviseEntry == null || revise == null) {
        return;
      }
      String path = at.path() + ".revise";
      StageAt target = byId.get(revise);
      if (target == null) {
        error(
            reviseEntry.value(),
            path,
            "No hay ninguna fase `" + revise + "`" + suggestion(revise, byId.keySet()));
      } else if (!ancestors(stage.id(), byId).contains(revise)) {
        error(
            reviseEntry.value(),
            path,
            "`"
                + revise
                + "` no va antes de esta puerta: `revise` tiene que ser una fase de la que"
                + " depende");
      } else if (target.stage().type() != StageType.AGENT) {
        error(
            reviseEntry.value(),
            path,
            "`"
                + revise
                + "` es una fase `"
                + target.stage().type().yaml()
                + "`: al pedir cambios, el comentario se manda al agente de una fase `agent`");
      }
    }

    /**
     * Una fase {@code github-check} espera la CI de la PR que abre una fase {@code github-pr} de la
     * que depende. Su {@code fix} es una fase {@code agent} anterior a esa {@code github-pr}: la
     * que dejó el worktree que se sube, que es el que corrige.
     */
    private void checkCi(StageAt at, Map<String, StageAt> byId) {
      StageDefinition stage = at.stage();
      Set<String> ancestors = ancestors(stage.id(), byId);
      List<String> pullRequests =
          ancestors.stream()
              .filter(a -> byId.get(a).stage().type() == StageType.GITHUB_PR)
              .sorted()
              .toList();
      if (pullRequests.isEmpty()) {
        error(
            at.node(),
            at.path() + ".dependsOn",
            "Una fase `github-check` espera la CI de la PR: ponla en `dependsOn` detrás de una"
                + " fase `github-pr`");
      }
      Entry fixEntry = at.fields().get("fix");
      String fix = stage.ci() == null ? null : stage.ci().fix();
      if (fixEntry == null || fix == null) {
        return;
      }
      String path = at.path() + ".fix";
      StageAt target = byId.get(fix);
      if (target == null) {
        error(
            fixEntry.value(),
            path,
            "No hay ninguna fase `" + fix + "`" + suggestion(fix, byId.keySet()));
      } else if (target.stage().type() != StageType.AGENT) {
        error(
            fixEntry.value(),
            path,
            "`"
                + fix
                + "` es una fase `"
                + target.stage().type().yaml()
                + "`: la CI roja la corrige el agente de una fase `agent`");
      } else if (pullRequests.stream().noneMatch(pr -> ancestors(pr, byId).contains(fix))) {
        error(
            fixEntry.value(),
            path,
            "`"
                + fix
                + "` no va antes de la fase `github-pr`: `fix` tiene que ser la fase cuyo worktree"
                + " se sube a la PR");
      }
    }

    /**
     * El juez de una fase {@code verification} (VA-B): que sus agentes existan, que {@code fix} sea
     * una fase {@code agent} de la que depende, y los avisos de independencia: un juez con el mismo
     * proveedor y modelo que el agente que juzga, una reserva que es el proveedor del autor y
     * varios jueces sin lente.
     */
    private void checkJudge(
        StageAt at, Map<String, StageAt> byId, Map<String, AgentDefinition> agentsByName) {
      JudgeSpec judge = at.stage().judge();
      boolean guide = judge.isGuide();
      Entry judgeEntry = at.fields().get(guide ? "guide" : "judge");
      String path = at.path() + (guide ? ".guide" : ".judge");
      Set<String> ancestors = ancestors(at.stage().id(), byId);
      StageAt judged = judgedStage(at, byId);
      AgentDefinition author =
          judged == null || judged.stage().agent() == null
              ? null
              : agentsByName.get(judged.stage().agent());
      String authorProvider = author == null ? null : providerOf(author);
      int withoutLens = 0;
      for (int i = 0; i < judge.agents().size(); i++) {
        JudgeSpec.Judge j = judge.agents().get(i);
        AgentDefinition agent = agentsByName.get(j.agent());
        if (agent == null) {
          error(
              judgeEntry.key(),
              guide ? path + ".agent" : path + ".agents[" + i + "]",
              "No hay ningún agente `"
                  + j.agent()
                  + "` en `agents`"
                  + suggestion(j.agent(), agentsByName.keySet()));
          continue;
        }
        withoutLens += j.lens() == null ? 1 : 0;
        if (guide) {
          // Quien ejecuta la guía no puntúa: da igual que sea el mismo modelo que el autor.
          if ("plan".equals(agent.permissionMode())) {
            warning(
                judgeEntry.key(),
                path + ".agent",
                "`"
                    + j.agent()
                    + "` va en `permissionMode: plan` (solo lectura): no podrá ejecutar los pasos"
                    + " de la guía. Dale `dontAsk` o `acceptEdits`");
          }
          continue;
        }
        if (judged != null
            && judged.stage().type() == StageType.AGENT
            && providerOf(agent).equals(providerOf(author))
            && java.util.Objects.equals(agent.model(), author == null ? null : author.model())) {
          warning(
              judgeEntry.key(),
              path + ".agents[" + i + "]",
              "El juez `"
                  + j.agent()
                  + "` usa el mismo modelo que `"
                  + judged.stage().id()
                  + "`: es menos independiente. Mejor otro proveedor u otro modelo");
        }
        if (agent.fallsBack()
            && authorProvider != null
            && agent.fallback().provider().equals(authorProvider)) {
          warning(
              judgeEntry.key(),
              path + ".agents[" + i + "]",
              "La reserva del juez `"
                  + j.agent()
                  + "` es `"
                  + authorProvider
                  + "`, el proveedor de `"
                  + judged.stage().id()
                  + "`: si se queda sin cuota, esperará en vez de cambiar a ella");
        }
      }
      if (withoutLens > 1) {
        warning(
            judgeEntry.key(),
            path + ".agents",
            "Hay "
                + withoutLens
                + " jueces sin lente mirando lo mismo: dan más con lentes distintas, p. ej."
                + " `{agent: juez-calidad, lens: correctness}` y `{agent: juez-seguridad, lens:"
                + " security}`");
      }
      if (judge.refuteAgent() != null && !agentsByName.containsKey(judge.refuteAgent())) {
        error(
            judgeEntry.key(),
            path + ".refuteAgent",
            "No hay ningún agente `"
                + judge.refuteAgent()
                + "` en `agents`"
                + suggestion(judge.refuteAgent(), agentsByName.keySet()));
      }
      Entry fixEntry = at.fields().get("fix");
      String fix = judge.fix();
      if (fixEntry == null || fix == null) {
        return;
      }
      StageAt target = byId.get(fix);
      if (target == null) {
        error(
            fixEntry.value(),
            at.path() + ".fix",
            "No hay ninguna fase `" + fix + "`" + suggestion(fix, byId.keySet()));
      } else if (target.stage().type() != StageType.AGENT) {
        error(
            fixEntry.value(),
            at.path() + ".fix",
            "`"
                + fix
                + "` es una fase `"
                + target.stage().type().yaml()
                + "`: lo que suspende el juez lo corrige el agente de una fase `agent`");
      } else if (!ancestors.contains(fix)) {
        error(
            fixEntry.value(),
            at.path() + ".fix",
            "`"
                + fix
                + "` no va antes de esta fase: `fix` tiene que ser la fase que dejó el worktree"
                + " que se juzga (ponla en `dependsOn`)");
      }
    }

    /**
     * La fase cuyo trabajo juzga una {@code verification}: la de {@code fix}, la de {@code
     * workspaceFrom} o la primera de la que depende que deja un worktree; {@code null} si no hay.
     */
    private static StageAt judgedStage(StageAt at, Map<String, StageAt> byId) {
      StageDefinition stage = at.stage();
      if (stage.judge() != null
          && stage.judge().fix() != null
          && byId.containsKey(stage.judge().fix())) {
        return byId.get(stage.judge().fix());
      }
      if (stage.workspaceFrom() != null) {
        return byId.get(stage.workspaceFrom().split("\\.")[0]);
      }
      return stage.dependsOn().stream()
          .map(d -> byId.get(d.stage()))
          .filter(d -> d != null && d.stage().type().hasWorkspace())
          .findFirst()
          .orElse(null);
    }

    /** El proveedor de un agente: {@code claude-code} si no dice otro. */
    private static String providerOf(AgentDefinition agent) {
      return agent == null || agent.provider() == null ? "claude-code" : agent.provider();
    }

    /**
     * Comprueba la condición de una fase: que se entienda, que solo lea datos de las fases de las
     * que depende (directa o indirectamente) y de {@code inputs}, y que sus tipos casen. El error
     * va en la línea y la columna del trozo que falla.
     */
    private void checkCondition(
        StageAt at,
        Map<String, StageAt> byId,
        Map<String, AgentDefinition> agents,
        List<InputDefinition> inputs) {
      Node node = at.fields().get("condition").value();
      String path = at.path() + ".condition";
      if (!(node instanceof ScalarNode scalar)) {
        return;
      }
      Set<String> ancestors = ancestors(at.stage().id(), byId);
      try {
        Condition.Expr expr = Condition.parse(scalar.getValue());
        Condition.check(
            expr,
            p -> conditionType(p, at.stage().id(), ancestors, byId, agents, inputs, CONDITION));
      } catch (Condition.SyntaxError e) {
        int[] position = position(scalar, Math.min(e.position(), scalar.getValue().length()));
        add(Severity.ERROR, path, position[0], position[1], e.getMessage());
      }
    }

    /** Fases de las que {@code stage} depende, directa o indirectamente. */
    private static Set<String> ancestors(String stage, Map<String, StageAt> byId) {
      Set<String> seen = new LinkedHashSet<>();
      List<String> pending = new ArrayList<>(List.of(stage));
      while (!pending.isEmpty()) {
        StageAt at = byId.get(pending.removeLast());
        if (at == null) {
          continue;
        }
        for (Dependency dep : at.stage().dependsOn()) {
          if (seen.add(dep.stage())) {
            pending.add(dep.stage());
          }
        }
      }
      seen.remove(stage);
      return seen;
    }

    /** Quién lee los datos de otras fases y cómo se escriben, para los mensajes de error. */
    private record DataReader(String who, String usage) {}

    private static final DataReader CONDITION =
        new DataReader(
            "una condición",
            "no es un dato que pueda leer una condición: usa `<fase>.status`, `<fase>.exitCode`,"
                + " `<fase>.<campo>` o `inputs.<nombre>`");

    private static final DataReader PROMPT =
        new DataReader(
            "un prompt",
            "no es un dato de otra fase: usa `{{stages.<fase>.output.<campo>}}`,"
                + " `{{stages.<fase>.<hijo>.output.<campo>}}`, `{{stages.<fase>.status}}` o"
                + " `{{stages.<fase>.exitCode}}`");

    /**
     * El tipo del dato al que lleva una ruta de una condición (o, con {@code reader} {@link
     * #PROMPT}, de una variable {@code {{stages.…}}} de un prompt), o un error si no vale.
     */
    private static Condition.Type conditionType(
        Condition.Path path,
        String stageId,
        Set<String> ancestors,
        Map<String, StageAt> byId,
        Map<String, AgentDefinition> agents,
        List<InputDefinition> inputs,
        DataReader reader) {
      List<String> parts = path.parts();
      String first = parts.getFirst();
      String usage = "`" + path.text() + "` " + reader.usage();
      if (reader == CONDITION && first.equals("repository") && !byId.containsKey(first)) {
        if (!path.text().equals(REPOSITORY_GITHUB)) {
          throw new Condition.SyntaxError(
              "`"
                  + path.text()
                  + "` no es un dato del repositorio: el único es `"
                  + REPOSITORY_GITHUB
                  + "`",
              path.position());
        }
        return Condition.Type.BOOLEAN;
      }
      if (first.equals("inputs")) {
        if (parts.size() != 2) {
          throw new Condition.SyntaxError(usage, path.position());
        }
        InputDefinition input =
            inputs.stream().filter(i -> i.name().equals(parts.get(1))).findFirst().orElse(null);
        if (input == null) {
          throw new Condition.SyntaxError(
              "`"
                  + path.text()
                  + "` usa un dato que no está en `inputs`"
                  + suggestion(parts.get(1), inputs.stream().map(InputDefinition::name).toList()),
              path.position());
        }
        return switch (input.type()) {
          case "number" -> Condition.Type.NUMBER;
          case "boolean" -> Condition.Type.BOOLEAN;
          default -> Condition.Type.STRING;
        };
      }
      StageAt source = byId.get(first);
      if (source == null) {
        throw new Condition.SyntaxError(
            "`" + first + "` no es ninguna fase ni `inputs`" + suggestion(first, byId.keySet()),
            path.position());
      }
      if (!ancestors.contains(first)) {
        throw new Condition.SyntaxError(
            "`"
                + first
                + "` no es una dependencia de `"
                + stageId
                + "`: "
                + reader.who()
                + " solo lee fases que han terminado antes (ponla en `dependsOn`)",
            path.position());
      }
      if (parts.size() < 2) {
        throw new Condition.SyntaxError(usage, path.position());
      }
      String field = parts.get(1);
      StageDefinition stage = source.stage();
      if (parts.size() == 2 && field.equals("status")) {
        return Condition.Type.STRING;
      }
      if (parts.size() == 2 && field.equals("exitCode")) {
        if (stage.type() != StageType.COMMAND) {
          throw new Condition.SyntaxError(
              "Solo las fases `command` tienen `exitCode`; `"
                  + first
                  + "` es `"
                  + stage.type().yaml()
                  + "`",
              path.position());
        }
        return Condition.Type.NUMBER;
      }
      if (stage.type() == StageType.PARALLEL) {
        if (parts.size() == 3) {
          ChildDefinition child = stage.child(field).orElse(null);
          if (child == null) {
            throw new Condition.SyntaxError(
                "La fase `"
                    + first
                    + "` no tiene ningún hijo `"
                    + field
                    + "`"
                    + suggestion(
                        field, stage.children().stream().map(ChildDefinition::id).toList()),
                path.position());
          }
          return outputType(
              path, null, agents.get(child.agent()), parts.get(2), first + "." + field);
        }
        if (parts.size() == 2) {
          boolean declared = false;
          for (ChildDefinition child : stage.children()) {
            AgentDefinition agent = agents.get(child.agent());
            String type = agent == null ? null : agent.outputFields().get(field);
            if (type != null && !type.equals("boolean")) {
              throw new Condition.SyntaxError(
                  "`"
                      + path.text()
                      + "` junta los hijos y solo vale para campos booleanos (es verdadero si"
                      + " algún hijo devuelve true); `"
                      + field
                      + "` es "
                      + type
                      + " en `"
                      + child.id()
                      + "`: usa `"
                      + first
                      + "."
                      + child.id()
                      + "."
                      + field
                      + "`",
                  path.position());
            }
            declared |= type != null;
          }
          if (!declared) {
            throw new Condition.SyntaxError(
                "Ningún hijo de `"
                    + first
                    + "` devuelve `"
                    + field
                    + "`: declara el campo en el `output` de su agente",
                path.position());
          }
          return Condition.Type.BOOLEAN;
        }
        throw new Condition.SyntaxError(usage, path.position());
      }
      if (stage.type() == StageType.AGENT && parts.size() == 2) {
        AgentDefinition agent = stage.agent() == null ? null : agents.get(stage.agent());
        return outputType(path, stage, agent, field, first);
      }
      if (stage.type() == StageType.VERIFICATION && stage.judge() != null) {
        return judgeType(path, stage, parts);
      }
      throw new Condition.SyntaxError(usage, path.position());
    }

    /**
     * El tipo de un dato del juez de una fase {@code verification} (VA-B): {@code score}, {@code
     * passed}, {@code findings}, {@code judgedSha} (AU-B) o {@code criteria.<id>.score}.
     */
    private static Condition.Type judgeType(
        Condition.Path path, StageDefinition stage, List<String> parts) {
      String field = parts.get(1);
      if (parts.size() == 2) {
        switch (field) {
          case "score" -> {
            return Condition.Type.NUMBER;
          }
          case "passed" -> {
            return Condition.Type.BOOLEAN;
          }
          case "findings" -> {
            return Condition.Type.LIST;
          }
          case "judgedSha" -> {
            return Condition.Type.STRING;
          }
          default -> {}
        }
      }
      if (parts.size() == 4 && field.equals("criteria") && parts.get(3).equals("score")) {
        List<String> ids = stage.judge().criteria().stream().map(JudgeSpec.Criterion::id).toList();
        if (!ids.isEmpty() && !ids.contains(parts.get(2))) {
          throw new Condition.SyntaxError(
              "La rúbrica de `"
                  + stage.id()
                  + "` no tiene el criterio `"
                  + parts.get(2)
                  + "`"
                  + suggestion(parts.get(2), ids),
              path.position());
        }
        return Condition.Type.NUMBER;
      }
      throw new Condition.SyntaxError(
          "`"
              + path.text()
              + "` no es un dato del juez: usa `"
              + stage.id()
              + ".score`, `"
              + stage.id()
              + ".passed`, `"
              + stage.id()
              + ".findings`, `"
              + stage.id()
              + ".judgedSha` o `"
              + stage.id()
              + ".criteria.<id>.score`",
          path.position());
    }

    /**
     * El tipo del campo {@code field} de la salida de una fase {@code agent} ({@code stage}) o de
     * un hijo ({@code stage} {@code null}): la del {@code outputSchema} de la fase si tiene, o la
     * del {@code output} de {@code agent}. Con un {@code outputSchema} en un fichero los campos no
     * se conocen hasta ejecutar, así que vale cualquiera.
     */
    private static Condition.Type outputType(
        Condition.Path path,
        StageDefinition stage,
        AgentDefinition agent,
        String field,
        String who) {
      if (stage != null && stage.outputSchemaPath() != null) {
        return Condition.Type.ANY;
      }
      boolean own = stage != null && stage.outputSchema() != null;
      Map<String, Object> schema =
          own ? stage.outputSchema() : agent == null ? null : agent.output();
      if (schema == null) {
        throw new Condition.SyntaxError(
            "`"
                + who
                + "` no devuelve salida estructurada: declara `output` en su agente"
                + (stage == null ? "" : " u `outputSchema` en la fase")
                + " para leer `"
                + field
                + "`",
            path.position());
      }
      Map<String, String> fields = AgentDefinition.fieldsOf(schema);
      String type = fields.get(field);
      if (type == null) {
        throw new Condition.SyntaxError(
            (own
                    ? "El `outputSchema` de la fase `" + stage.id() + "`"
                    : "El `output` del agente `" + agent.name() + "`")
                + " no tiene el campo `"
                + field
                + "`"
                + suggestion(field, fields.keySet()),
            path.position());
      }
      return switch (type) {
        case "boolean" -> Condition.Type.BOOLEAN;
        case "number", "integer" -> Condition.Type.NUMBER;
        case "string" -> Condition.Type.STRING;
        default -> Condition.Type.ANY;
      };
    }

    private void checkWorkspace(StageAt at, Map<String, StageAt> byId) {
      StageDefinition stage = at.stage();
      List<String> agentDeps =
          stage.dependsOn().stream()
              .map(Dependency::stage)
              .filter(d -> byId.containsKey(d) && byId.get(d).stage().type().hasWorkspace())
              .toList();
      if (stage.workspaceFrom() != null) {
        Node node = at.fields().get("workspaceFrom").value();
        String path = at.path() + ".workspaceFrom";
        int dot = stage.workspaceFrom().indexOf('.');
        String from = dot < 0 ? stage.workspaceFrom() : stage.workspaceFrom().substring(0, dot);
        String child = dot < 0 ? null : stage.workspaceFrom().substring(dot + 1);
        Dependency dep =
            stage.dependsOn().stream().filter(d -> d.stage().equals(from)).findFirst().orElse(null);
        StageDefinition source =
            dep == null || !byId.containsKey(from) ? null : byId.get(from).stage();
        if (stage.workspace() == WorkspaceMode.ISOLATED) {
          error(
              node,
              path,
              "`workspaceFrom` no tiene sentido con `workspace: isolated-worktree`: quita uno de"
                  + " los dos");
        } else if (dep == null) {
          error(
              node,
              path,
              "`workspaceFrom` tiene que ser una de las fases de `dependsOn`"
                  + (agentDeps.isEmpty() ? "" : ": " + String.join(", ", agentDeps)));
        } else if (!agentDeps.contains(dep.stage())) {
          error(node, path, "`" + dep.stage() + "` no es una fase con worktree");
        } else if (child != null && source.type() != StageType.PARALLEL) {
          error(
              node,
              path,
              "`"
                  + from
                  + "` no es una fase `parallel`: `<fase>.<hijo>` solo vale para continuar el"
                  + " worktree de un hijo");
        } else if (child != null && source.child(child).isEmpty()) {
          error(
              node,
              path,
              "La fase `"
                  + from
                  + "` no tiene ningún hijo `"
                  + child
                  + "`"
                  + suggestion(
                      child, source.children().stream().map(ChildDefinition::id).toList()));
        } else if (dep.optional()) {
          error(
              node,
              path,
              "`"
                  + dep.stage()
                  + "` es una dependencia opcional: si se omite no habría worktree que continuar");
        }
        return;
      }
      if (stage.workspace() == WorkspaceMode.INHERIT && agentDeps.size() > 1) {
        error(
            at.node(),
            at.path() + ".workspace",
            "La fase `"
                + stage.id()
                + "` depende de varias fases con worktree ("
                + String.join(", ", agentDeps)
                + "): indica con `workspaceFrom` cuál continúa, o pon `workspace:"
                + " isolated-worktree` para empezar un worktree nuevo");
      }
    }

    private void checkCycles(List<StageAt> stages, Map<String, StageAt> byId) {
      Map<String, Integer> state = new HashMap<>();
      Set<Set<String>> reported = new HashSet<>();
      for (StageAt stage : stages) {
        visit(stage.stage().id(), byId, state, new ArrayList<>(), reported);
      }
    }

    /** Recorrido en profundidad: 1 = en la pila, 2 = terminado. */
    private void visit(
        String id,
        Map<String, StageAt> byId,
        Map<String, Integer> state,
        List<String> stack,
        Set<Set<String>> reported) {
      Integer current = state.get(id);
      if (current != null && current == 2) {
        return;
      }
      if (current != null && current == 1) {
        List<String> cycle = new ArrayList<>(stack.subList(stack.indexOf(id), stack.size()));
        if (reported.add(new HashSet<>(cycle))) {
          cycle.add(id);
          StageAt first = byId.get(id);
          error(
              first.node(),
              first.path() + ".dependsOn",
              "Las dependencias forman un ciclo: " + String.join(" → ", cycle));
        }
        return;
      }
      StageAt stage = byId.get(id);
      if (stage == null) {
        return;
      }
      state.put(id, 1);
      stack.add(id);
      for (Dependency dep : stage.stage().dependsOn()) {
        if (!dep.stage().equals(id)) {
          visit(dep.stage(), byId, state, stack, reported);
        }
      }
      stack.remove(stack.size() - 1);
      state.put(id, 2);
    }

    /** Las fases del workflow por id, los agentes por nombre y los datos de entrada. */
    private record Stages(
        Map<String, StageAt> byId,
        Map<String, AgentDefinition> agents,
        List<InputDefinition> inputs) {}

    /**
     * Fases que usan el prompt del agente {@code agent}: las {@code agent} y las {@code parallel}
     * con un hijo de ese agente, sin prompt propio.
     */
    private static List<String> promptReaders(String agent, List<StageAt> stages) {
      List<String> readers = new ArrayList<>();
      for (StageAt at : stages) {
        StageDefinition stage = at.stage();
        boolean uses =
            switch (stage.type()) {
              case AGENT -> agent.equals(stage.agent()) && stage.prompt() == null;
              case PARALLEL ->
                  stage.children().stream()
                      .anyMatch(c -> agent.equals(c.agent()) && c.prompt() == null);
              default -> false;
            };
        if (uses) {
          readers.add(stage.id());
        }
      }
      return readers;
    }

    /**
     * Comprueba una variable {@code {{stages.…}}} desde la fase {@code reader}: que tenga una de
     * sus formas, que la fase sea una dependencia (directa o indirecta) y que el campo esté en su
     * salida, como en las condiciones. Devuelve el error o {@code null}.
     */
    private static String stageVariable(String variable, String reader, Stages scope) {
      List<String> data = Condition.promptPath(variable);
      if (data == null) {
        return "`{{" + variable + "}}` " + PROMPT.usage();
      }
      String first = data.getFirst();
      StageAt source = scope.byId().get(first);
      if (source == null) {
        return "`{{"
            + variable
            + "}}`: no hay ninguna fase `"
            + first
            + "`"
            + suggestion(first, scope.byId().keySet());
      }
      if (source.stage().type() == StageType.PARALLEL
          && data.size() == 2
          && !List.of("status", "exitCode").contains(data.get(1))) {
        return "`{{"
            + variable
            + "}}`: `"
            + first
            + "` es `parallel` y cada hijo devuelve su salida; usa `{{stages."
            + first
            + ".<hijo>.output."
            + data.get(1)
            + "}}`";
      }
      try {
        conditionType(
            new Condition.Path(data, 0),
            reader,
            ancestors(reader, scope.byId()),
            scope.byId(),
            scope.agents(),
            scope.inputs(),
            PROMPT);
        return null;
      } catch (Condition.SyntaxError e) {
        return "`{{" + variable + "}}`: " + e.getMessage();
      }
    }

    /**
     * Comprueba las variables de un prompt. Las {@code {{stages.…}}} se comprueban desde cada fase
     * que usa el prompt ({@code readers}).
     */
    private void checkVariables(
        Node node, String path, Set<String> inputs, Stages scope, List<String> readers) {
      if (!(node instanceof ScalarNode scalar)) {
        return;
      }
      String value = scalar.getValue();
      Matcher matcher = VARIABLE.matcher(value);
      while (matcher.find()) {
        String variable = matcher.group(1).strip();
        int[] position = position(scalar, matcher.start());
        if (variable.startsWith("inputs.")) {
          String name = variable.substring("inputs.".length());
          if (!inputs.contains(name)) {
            add(
                Severity.ERROR,
                path,
                position[0],
                position[1],
                "`{{"
                    + variable
                    + "}}` usa un dato que no está en `inputs`"
                    + suggestion(name, inputs));
          }
        } else if (variable.startsWith("stages.")) {
          Set<String> problems = new LinkedHashSet<>();
          for (String reader : readers) {
            String problem = stageVariable(variable, reader, scope);
            if (problem != null) {
              problems.add(problem);
            }
          }
          for (String problem : problems) {
            add(Severity.ERROR, path, position[0], position[1], problem);
          }
        } else if (!CONTEXT_VARIABLES.contains(variable)) {
          add(
              Severity.ERROR,
              path,
              position[0],
              position[1],
              "Variable `{{"
                  + variable
                  + "}}` desconocida"
                  + suggestion(variable, CONTEXT_VARIABLES)
                  + ". Admite: "
                  + String.join(", ", CONTEXT_VARIABLES)
                  + ", inputs.<nombre> y stages.<fase>.output.<campo>");
        }
      }
    }

    /**
     * Línea y columna de un carácter del valor. Exacto en los bloques {@code |} y en los valores de
     * una línea; en el resto, el inicio del valor.
     */
    private int[] position(ScalarNode scalar, int index) {
      Mark start = scalar.getStartMark();
      String value = scalar.getValue();
      DumperOptions.ScalarStyle style = scalar.getScalarStyle();
      if (style == DumperOptions.ScalarStyle.LITERAL) {
        int lineDelta = 0;
        int lineStart = 0;
        for (int i = 0; i < index; i++) {
          if (value.charAt(i) == '\n') {
            lineDelta++;
            lineStart = i + 1;
          }
        }
        int contentLine = start.getLine() + 1;
        return new int[] {
          contentLine + lineDelta + 1, blockIndent(contentLine) + index - lineStart + 1
        };
      }
      boolean singleLine =
          start.getLine() == scalar.getEndMark().getLine()
              && style != DumperOptions.ScalarStyle.FOLDED;
      if (singleLine) {
        int quote =
            style == DumperOptions.ScalarStyle.DOUBLE_QUOTED
                    || style == DumperOptions.ScalarStyle.SINGLE_QUOTED
                ? 1
                : 0;
        return new int[] {start.getLine() + 1, start.getColumn() + quote + index + 1};
      }
      return new int[] {start.getLine() + 1, start.getColumn() + 1};
    }

    /** Sangría del bloque que empieza en esa línea (desde 0): la de su primera línea con texto. */
    private int blockIndent(int fromLine) {
      String[] lines = source.split("\n", -1);
      for (int i = fromLine; i < lines.length; i++) {
        String line = lines[i];
        if (!line.isBlank()) {
          return line.length() - line.stripLeading().length();
        }
      }
      return 0;
    }

    // ---- Búsquedas para situar errores --------------------------------------------------------

    private Node agentsNode;

    private Node agentNode(String name) {
      Entry agent = agentEntry(name);
      return agent == null ? null : agent.key();
    }

    private Node promptNode(String name) {
      Entry agent = agentEntry(name);
      if (agent == null || !(agent.value() instanceof MappingNode mapping)) {
        return null;
      }
      for (NodeTuple tuple : mapping.getValue()) {
        if (tuple.getKeyNode() instanceof ScalarNode key && key.getValue().equals("prompt")) {
          return tuple.getValueNode();
        }
      }
      return null;
    }

    private Entry agentEntry(String name) {
      if (!(agentsNode instanceof MappingNode mapping)) {
        return null;
      }
      for (NodeTuple tuple : mapping.getValue()) {
        if (tuple.getKeyNode() instanceof ScalarNode key && key.getValue().equals(name)) {
          return new Entry(key, tuple.getValueNode());
        }
      }
      return null;
    }

    // ---- Lectura de nodos ---------------------------------------------------------------------

    /** Una clave del YAML con su valor. */
    private record Entry(Node key, Node value) {}

    /**
     * Las claves de un objeto, en orden. Con {@code known} distinto de {@code null}, una clave que
     * no está ni ahí ni en {@code future} es un error. Devuelve {@code null} si no es un objeto.
     */
    private Map<String, Entry> mapping(
        Node node, String path, Set<String> known, Map<String, String> future) {
      if (!(node instanceof MappingNode mapping)) {
        error(
            node,
            path,
            (path.isEmpty() ? "El documento" : "`" + path + "`")
                + " debe ser un objeto con claves (`clave: valor`)");
        return null;
      }
      if (path.equals("agents")) {
        agentsNode = node;
      }
      Map<String, Entry> fields = new LinkedHashMap<>();
      for (NodeTuple tuple : mapping.getValue()) {
        Node keyNode = tuple.getKeyNode();
        if (!(keyNode instanceof ScalarNode scalar)) {
          error(keyNode, path, "Las claves deben ser texto");
          continue;
        }
        String key = scalar.getValue();
        String fieldPath = path.isEmpty() ? key : path + "." + key;
        if (fields.containsKey(key)) {
          error(
              keyNode,
              fieldPath,
              "`"
                  + key
                  + "` está repetida (la otra en la línea "
                  + line(fields.get(key).key())
                  + ")");
          continue;
        }
        if (known != null && !known.contains(key) && !future.containsKey(key)) {
          Set<String> candidates = new LinkedHashSet<>(known);
          candidates.addAll(future.keySet());
          error(
              keyNode, fieldPath, "Clave `" + key + "` desconocida" + suggestion(key, candidates));
          continue;
        }
        fields.put(key, new Entry(keyNode, tuple.getValueNode()));
      }
      return fields;
    }

    private String text(Entry entry, String path) {
      return entry == null ? null : scalarText(entry.value(), path);
    }

    /** Texto no vacío; {@code null} (y un error) si es una lista, un objeto o está vacío. */
    private String scalarText(Node node, String path) {
      if (!(node instanceof ScalarNode scalar)) {
        error(node, path, "`" + path + "` debe ser un texto, no una lista ni un objeto");
        return null;
      }
      if (isNull(node) || scalar.getValue().isBlank()) {
        error(node, path, "`" + path + "` está vacío");
        return null;
      }
      return scalar.getValue();
    }

    private Integer integer(Entry entry, String path, int min, int max) {
      if (entry == null) {
        return null;
      }
      String value = scalarText(entry.value(), path);
      if (value == null) {
        return null;
      }
      try {
        int number = Integer.parseInt(value.strip());
        if (number < min || number > max) {
          error(entry.value(), path, "`" + path + "` debe estar entre " + min + " y " + max);
          return null;
        }
        return number;
      } catch (NumberFormatException e) {
        error(entry.value(), path, "`" + path + "` debe ser un número entero");
        return null;
      }
    }

    private BigDecimal decimal(Entry entry, String path, BigDecimal min, BigDecimal max) {
      if (entry == null) {
        return null;
      }
      String value = scalarText(entry.value(), path);
      if (value == null) {
        return null;
      }
      try {
        BigDecimal number = new BigDecimal(value.strip());
        if ((min != null && number.compareTo(min) < 0)
            || (max != null && number.compareTo(max) > 0)) {
          error(
              entry.value(),
              path,
              "`"
                  + path
                  + "` debe estar entre "
                  + min.toPlainString()
                  + " y "
                  + max.toPlainString());
          return null;
        }
        return number;
      } catch (NumberFormatException e) {
        error(entry.value(), path, "`" + path + "` debe ser un número");
        return null;
      }
    }

    /** {@link Boolean#TRUE}, {@link Boolean#FALSE} o {@code null} si falta o no es booleano. */
    private Object bool(Entry entry, String path) {
      if (entry == null) {
        return null;
      }
      Node node = entry.value();
      if (node instanceof ScalarNode scalar && Tag.BOOL.equals(node.getTag())) {
        return Boolean.parseBoolean(scalar.getValue().toLowerCase(java.util.Locale.ROOT));
      }
      error(node, path, "`" + path + "` debe ser `true` o `false`");
      return null;
    }

    private static boolean isNull(Node node) {
      return Tag.NULL.equals(node.getTag());
    }

    // ---- Problemas ----------------------------------------------------------------------------

    private void error(Node node, String path, String message) {
      add(Severity.ERROR, path, node, message);
    }

    private void warning(Node node, String path, String message) {
      add(Severity.WARNING, path, node, message);
    }

    private void add(Severity severity, String path, Node node, String message) {
      Mark mark = node == null ? null : node.getStartMark();
      add(
          severity,
          path,
          mark == null ? null : mark.getLine() + 1,
          mark == null ? null : mark.getColumn() + 1,
          message);
    }

    private void add(Severity severity, String path, Integer line, Integer column, String message) {
      problems.add(new Problem(severity, path, line, column, message));
    }

    private static int line(Node node) {
      return node.getStartMark().getLine() + 1;
    }

    private static String yamlProblem(MarkedYAMLException e) {
      String problem = e.getProblem() != null ? e.getProblem() : e.getContext();
      return problem == null ? "formato incorrecto" : problem;
    }
  }

  /**
   * «; ¿quisiste decir `x`?» si hay un candidato a dos cambios o menos (uno en palabras cortas), o
   * nada.
   */
  static String suggestion(String value, java.util.Collection<String> candidates) {
    String best = null;
    int bestDistance = value.length() <= 4 ? 2 : 3;
    for (String candidate : candidates) {
      int distance =
          distance(
              value.toLowerCase(java.util.Locale.ROOT),
              candidate.toLowerCase(java.util.Locale.ROOT));
      if (distance < bestDistance) {
        best = candidate;
        bestDistance = distance;
      }
    }
    return best == null ? "" : "; ¿quisiste decir `" + best + "`?";
  }

  /** Distancia de edición contando como un solo cambio intercambiar dos letras seguidas. */
  private static int distance(String a, String b) {
    int[][] d = new int[a.length() + 1][b.length() + 1];
    for (int i = 0; i <= a.length(); i++) {
      d[i][0] = i;
    }
    for (int j = 0; j <= b.length(); j++) {
      d[0][j] = j;
    }
    for (int i = 1; i <= a.length(); i++) {
      for (int j = 1; j <= b.length(); j++) {
        int cost = a.charAt(i - 1) == b.charAt(j - 1) ? 0 : 1;
        d[i][j] = Math.min(Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1), d[i - 1][j - 1] + cost);
        if (i > 1
            && j > 1
            && a.charAt(i - 1) == b.charAt(j - 2)
            && a.charAt(i - 2) == b.charAt(j - 1)) {
          d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
        }
      }
    }
    return d[a.length()][b.length()];
  }
}
