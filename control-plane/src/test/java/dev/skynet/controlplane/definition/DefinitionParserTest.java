package dev.skynet.controlplane.definition;

import static org.assertj.core.api.Assertions.assertThat;

import dev.skynet.controlplane.definition.DefinitionParser.Expectations;
import dev.skynet.controlplane.definition.DefinitionParser.Parsed;
import dev.skynet.controlplane.definition.Problem.Severity;
import dev.skynet.controlplane.definition.StageDefinition.Approval;
import dev.skynet.controlplane.definition.StageDefinition.ChildDefinition;
import dev.skynet.controlplane.definition.StageDefinition.Dependency;
import dev.skynet.controlplane.definition.StageDefinition.Retry;
import dev.skynet.controlplane.definition.StageDefinition.Risk;
import dev.skynet.controlplane.workitem.WorkItemType;
import dev.skynet.protocol.AgentFailure;
import dev.skynet.protocol.runner.VerificationCheck;
import java.math.BigDecimal;
import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.Test;

/** Lectura y validación del YAML de un workflow: cada error con su posición y un mensaje útil. */
class DefinitionParserTest {

  static final String ADHOC =
      """
      id: adhoc
      version: 1
      name: Agente suelto
      inputs:
        prompt:
          type: text
          required: true
      stages:
        - id: agent
          type: agent
          prompt: "{{inputs.prompt}}"
      """;

  /** El ejemplo de §11 de la especificación, con sus agentes declarados. */
  static final String SDD =
      """
      id: sdd-feature
      version: 1

      inputs:
        issue:
          type: string
          required: true

      agents:
        analyst:
          prompt: Analiza {{inputs.issue}}
        architect:
          prompt: Planifica {{workItem.title}}
        developer:
          prompt: Implementa {{workItem.key}}
          tools: [Read, Edit, Write, "Bash(git:*)"]
          limits:
            maxBudgetUsd: 3
        quality-reviewer:
          prompt: Revisa la calidad de {{workItem.key}}
          output:
            type: object
            properties:
              hasBlockingFindings:
                type: boolean
        security-reviewer:
          prompt: Revisa la seguridad de {{workItem.key}}
          output:
            type: object
            properties:
              hasBlockingFindings:
                type: boolean

      stages:
        - id: specification
          type: agent
          agent: analyst
          promptTemplate: prompts/specification.md
          outputSchema: schemas/specification.json
          artifacts:
            - openspec/proposal.md
          retry:
            maxAttempts: 2

        - id: plan
          type: agent
          agent: architect
          dependsOn: [specification]

        - id: approval
          type: human-approval
          dependsOn: [plan]
          action: Aprobar el plan de {{workItem.key}}

        - id: implementation
          type: agent
          agent: developer
          dependsOn: [approval]
          workspace: isolated-worktree

        - id: tests
          type: command
          dependsOn: [implementation]
          command: ./mvnw verify

        - id: review
          type: parallel
          dependsOn: [tests]
          children:
            - agent: quality-reviewer
            - agent: security-reviewer

        - id: fix-review-findings
          type: agent
          agent: developer
          dependsOn: [review]
          condition: review.hasBlockingFindings

        - id: pull-request
          type: github-pr
          dependsOn:
            - review
            - fix-review-findings?
          workspaceFrom: review

        - id: merge
          type: github-merge
          dependsOn: [pull-request]
      """;

  @Test
  void adhocIsValidAndPublishable() {
    Parsed parsed = parse(ADHOC);
    assertThat(parsed.validation().problems()).isEmpty();
    assertThat(parsed.validation().publishable()).isTrue();
    WorkflowDefinition definition = parsed.definition();
    assertThat(definition.key()).isEqualTo("adhoc");
    assertThat(definition.name()).isEqualTo("Agente suelto");
    assertThat(definition.inputs())
        .containsExactly(new InputDefinition("prompt", "text", true, null, null));
    assertThat(definition.stages()).hasSize(1);
    assertThat(definition.stages().getFirst().type()).isEqualTo(StageType.AGENT);
  }

  @Test
  void theSpecificationExampleIsValidButWaitsForLaterMilestones() {
    Parsed parsed = parse(SDD);
    assertThat(errors(parsed)).isEmpty();
    assertThat(parsed.validation().valid()).isTrue();
    assertThat(parsed.validation().publishable()).isFalse();
    assertThat(messages(parsed, Severity.UNSUPPORTED))
        .contains("`promptTemplate` todavía no se usa: llega en S3")
        .noneMatch(m -> m.contains("github-merge"));
    assertThat(parsed.definition().stage("merge").orElseThrow().merge())
        .isEqualTo(MergeSpec.DEFAULT);

    WorkflowDefinition definition = parsed.definition();
    assertThat(definition.stage("pull-request").orElseThrow().dependsOn())
        .containsExactly(
            new Dependency("review", false), new Dependency("fix-review-findings", true));
    AgentDefinition developer = definition.agent("developer").orElseThrow();
    assertThat(developer.tools()).containsExactly("Read", "Edit", "Write", "Bash(git:*)");
    assertThat(developer.maxBudgetUsd()).isEqualByComparingTo(new BigDecimal("3"));
    assertThat(definition.stage("implementation").orElseThrow().workspace())
        .isEqualTo(StageDefinition.WorkspaceMode.ISOLATED);
    assertThat(definition.stage("specification").orElseThrow().outputSchemaPath())
        .isEqualTo("schemas/specification.json");
  }

  @Test
  void commandStagesRunAShellCommandInTheWorktreeTheyContinue() {
    Parsed parsed =
        parse(
            """
            id: comandos
            stages:
              - id: implement
                type: agent
                prompt: Implementa
              - id: tests
                type: command
                command: ./gradlew test
                dependsOn: [implement]
              - id: review
                type: agent
                prompt: Revisa
                dependsOn: [implement, tests]
                workspaceFrom: tests
            """);
    assertThat(parsed.validation().problems()).isEmpty();
    assertThat(parsed.validation().publishable()).isTrue();
    StageDefinition tests = parsed.definition().stage("tests").orElseThrow();
    assertThat(tests.type()).isEqualTo(StageType.COMMAND);
    assertThat(tests.command()).isEqualTo("./gradlew test");
    assertThat(tests.agent()).isNull();
  }

  @Test
  void parallelStagesRunTheirChildrenAtOnce() {
    Parsed parsed =
        parse(
            """
            id: revision
            agents:
              calidad:
                prompt: Revisa la calidad
              seguridad:
                prompt: Revisa la seguridad
            stages:
              - id: implement
                type: agent
                prompt: Implementa
              - id: review
                type: parallel
                dependsOn: [implement]
                children:
                  - agent: calidad
                  - agent: seguridad
                  - id: seguridad-estricta
                    agent: seguridad
                    prompt: Revisa la seguridad con lupa
              - id: fix
                type: agent
                prompt: Corrige
                dependsOn: [review]
              - id: harden
                type: command
                command: make harden
                dependsOn: [review, fix]
                workspaceFrom: review.seguridad
            """);
    assertThat(parsed.validation().problems()).isEmpty();
    assertThat(parsed.validation().publishable()).isTrue();
    StageDefinition review = parsed.definition().stage("review").orElseThrow();
    assertThat(review.type()).isEqualTo(StageType.PARALLEL);
    assertThat(review.children())
        .containsExactly(
            new ChildDefinition("calidad", "calidad", null),
            new ChildDefinition("seguridad", "seguridad", null),
            new ChildDefinition("seguridad-estricta", "seguridad", "Revisa la seguridad con lupa"));
  }

  @Test
  void aParallelStageHasChildrenWithAgentsAndNothingElse() {
    Parsed parsed =
        parse(
            """
            id: revision
            inputs:
              rama:
                type: string
            agents:
              calidad:
                prompt: Revisa
              mudo:
                description: sin prompt
            stages:
              - id: sin-hijos
                type: parallel
              - id: con-agente
                type: parallel
                agent: calidad
                children:
                  - agent: calidad
              - id: hijos-mal
                type: parallel
                children:
                  - prompt: hola
                  - agent: calidad
                  - agent: calidad
                  - agent: nadie
                  - agent: mudo
                  - id: Mal
                    agent: calidad
                  - id: otro
                    agent: calidad
                    prompt: "{{inputs.nada}}"
              - id: agente
                type: agent
                prompt: hola
                children:
                  - agent: calidad
              - id: sigue
                type: agent
                prompt: hola
                dependsOn: [hijos-mal, agente]
                workspaceFrom: hijos-mal.seguridad
              - id: sigue-agente
                type: agent
                prompt: hola
                dependsOn: [agente]
                workspaceFrom: agente.calidad
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .containsExactly(
            "A esta fase le falta `children`, los agentes que se ejecutan a la vez, p. ej."
                + " `children: [{agent: calidad}, {agent: seguridad}]`",
            "Una fase `parallel` no tiene agente propio: pon `agent` en cada hijo de `children`",
            "A este hijo le falta `agent`, el agente de `agents` que lo ejecuta",
            "Ya hay otro hijo `calidad` en esta fase: ponle a uno un `id` distinto, p. ej."
                + " `id: calidad-2`",
            "No hay ningún agente `nadie` en `agents`",
            "El hijo `mudo` no tiene prompt: escríbelo en el hijo o en el agente `mudo`",
            "`Mal` no vale como id de hijo: usa minúsculas, números y guiones, empezando por una"
                + " letra",
            "`{{inputs.nada}}` usa un dato que no está en `inputs`",
            "`children` solo vale en fases `type: parallel`; esta es `agent`",
            "La fase `hijos-mal` no tiene ningún hijo `seguridad`",
            "`agente` no es una fase `parallel`: `<fase>.<hijo>` solo vale para continuar el"
                + " worktree de un hijo");
  }

  /** Revisores con salida estructurada, un comando y una corrección que depende de ellos. */
  static final String REVIEW =
      """
      id: revision
      inputs:
        foco:
          type: string
        estricto:
          type: boolean
      agents:
        calidad:
          prompt: Revisa
          output:
            type: object
            properties:
              hasBlockingFindings:
                type: boolean
              score:
                type: number
        seguridad:
          prompt: Revisa
          output:
            type: object
            properties:
              hasBlockingFindings:
                type: boolean
              summary:
                type: string
        plano:
          prompt: Implementa
      stages:
        - id: implement
          type: agent
          agent: plano
        - id: tests
          type: command
          command: make test
          dependsOn: [implement]
        - id: review
          type: parallel
          dependsOn: [tests]
          children:
            - agent: calidad
            - agent: seguridad
        - id: fix
          type: agent
          prompt: Corrige
          dependsOn: [review]
          condition: %s
      """;

  @Test
  void conditionsReadStatusesExitCodesOutputsAndInputs() {
    for (String condition :
        List.of(
            "review.hasBlockingFindings",
            "review.calidad.score >= 7 && !review.seguridad.hasBlockingFindings",
            "tests.exitCode == 0 || implement.status == 'SUCCEEDED'",
            "inputs.estricto && inputs.foco in ['seguridad', 'calidad']",
            "review.seguridad.summary != null")) {
      Parsed parsed = parse(REVIEW.formatted("\"" + condition + "\""));
      assertThat(parsed.validation().problems()).as(condition).isEmpty();
      assertThat(parsed.validation().publishable()).isTrue();
      assertThat(parsed.definition().stage("fix").orElseThrow().condition()).isEqualTo(condition);
    }
    AgentDefinition calidad =
        parse(REVIEW.formatted("review.hasBlockingFindings"))
            .definition()
            .agent("calidad")
            .orElseThrow();
    assertThat(calidad.outputFields())
        .containsExactly(
            java.util.Map.entry("hasBlockingFindings", "boolean"),
            java.util.Map.entry("score", "number"));
  }

  @Test
  void eachWrongConditionSaysWhatAndWhere() {
    assertCondition("review.hasBlockingFindings &&", "La condición termina antes de tiempo", 29);
    assertCondition("nadie.status == 'X'", "`nadie` no es ninguna fase ni `inputs`", 0);
    assertCondition(
        "fix.status == 'X'",
        "`fix` no es una dependencia de `fix`: una condición solo lee fases que han terminado"
            + " antes (ponla en `dependsOn`)",
        0);
    assertCondition(
        "implement.exitCode == 0",
        "Solo las fases `command` tienen `exitCode`; `implement` es `agent`",
        0);
    assertCondition(
        "implement.done",
        "`implement` no devuelve salida estructurada: declara `output` en su agente u"
            + " `outputSchema` en la fase para leer `done`",
        0);
    assertCondition(
        "review.calidad.nada", "El `output` del agente `calidad` no tiene el campo `nada`", 0);
    assertCondition("review.otro.score > 1", "La fase `review` no tiene ningún hijo `otro`", 0);
    assertCondition(
        "review.score > 1",
        "`review.score` junta los hijos y solo vale para campos booleanos (es verdadero si algún"
            + " hijo devuelve true); `score` es number en `calidad`: usa `review.calidad.score`",
        0);
    assertCondition(
        "review.nada",
        "Ningún hijo de `review` devuelve `nada`: declara el campo en el `output` de su agente",
        0);
    assertCondition(
        "inputs.rama == 'main'", "`inputs.rama` usa un dato que no está en `inputs`", 0);
    assertCondition(
        "tests.exitCode", "La condición tiene que ser verdadera o falsa, y esto es un número", 0);
    assertCondition("tests.exitCode == 'cero'", "No se puede comparar un número con un texto", 15);
    assertCondition(
        "tests",
        "`tests` no es un dato que pueda leer una condición: usa `<fase>.status`,"
            + " `<fase>.exitCode`, `<fase>.<campo>` o `inputs.<nombre>`",
        0);
  }

  /** {@code index}: carácter de la condición donde está el error. */
  private static void assertCondition(String condition, String message, int index) {
    Parsed parsed = parse(REVIEW.formatted("\"" + condition + "\""));
    assertThat(errors(parsed))
        .as(condition)
        .singleElement()
        .satisfies(
            p -> {
              assertThat(p.message()).isEqualTo(message);
              assertThat(p.path()).isEqualTo("stages.fix.condition");
              assertThat(p.column()).isEqualTo(index + 17);
            });
  }

  @Test
  void conditionalStagesOnlyEvaluateTheirCondition() {
    Parsed parsed =
        parse(
            """
            id: ramas
            stages:
              - id: tests
                type: command
                command: make test
              - id: si-falla
                type: conditional
                dependsOn: [tests]
                condition: tests.exitCode != 0
              - id: mal
                type: conditional
                prompt: hola
              - id: avisar
                type: agent
                prompt: Avisa
                dependsOn: [si-falla]
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .containsExactly(
            "A esta fase le falta `condition`, p. ej. `condition: review.hasBlockingFindings`",
            "Una fase `conditional` no hace trabajo, solo evalúa su condición: quita `prompt`");
    assertThat(parsed.definition().stage("si-falla").orElseThrow().type())
        .isEqualTo(StageType.CONDITIONAL);
  }

  @Test
  void anOutputIsAnObjectSchemaWithTypedFields() {
    Parsed parsed =
        parse(
            """
            id: salidas
            agents:
              lista:
                prompt: a
                output: [ok]
              sin-tipo:
                prompt: a
                output:
                  properties:
                    ok:
                      type: boolean
              sin-campos:
                prompt: a
                output:
                  type: object
              campos-mal:
                prompt: a
                output:
                  type: object
                  properties:
                    1mal:
                      type: boolean
                    raro:
                      type: fecha
            stages:
              - id: a
                type: agent
                agent: lista
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .containsExactly(
            "`output` debe ser un JSON Schema de un objeto, p. ej. `output: {type: object,"
                + " properties: {hasBlockingFindings: {type: boolean}}}`",
            "La salida estructurada tiene que ser un objeto: pon `type: object` y sus campos en"
                + " `properties`",
            "A `output` le faltan sus campos en `properties`, p. ej. `output: {type: object,"
                + " properties: {hasBlockingFindings: {type: boolean}}}`",
            "`1mal` no vale como campo de `output`: usa letras, números y `_`, empezando por una"
                + " letra",
            "El campo `raro` de `output` necesita `type`: boolean, string, number, integer, array,"
                + " object");
  }

  @Test
  void aCommandStageHasACommandAndNothingElse() {
    Parsed parsed =
        parse(
            """
            id: comandos
            agents:
              dev:
                prompt: hola
            stages:
              - id: sin-comando
                type: command
              - id: con-agente
                type: command
                agent: dev
                prompt: hola
                command: make
              - id: con-variables
                type: command
                command: "git checkout {{inputs.rama}}"
              - id: agente
                type: agent
                agent: dev
                command: make
              - id: varios
                type: agent
                prompt: x
                dependsOn: [con-agente, con-variables]
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .containsExactly(
            "A esta fase le falta `command`, el comando que se ejecuta en el worktree, p. ej."
                + " `command: ./gradlew test`",
            "Una fase `command` ejecuta un comando, no un agente: quita `agent`",
            "Una fase `command` ejecuta un comando, no un agente: quita `prompt`",
            "Los comandos no admiten variables `{{...}}`: un dato de entrada podría colar otro"
                + " comando. Escríbelo tal cual",
            "`command` solo vale en fases `type: command`; esta es `agent`",
            "La fase `varios` depende de varias fases con worktree (con-agente, con-variables):"
                + " indica con `workspaceFrom` cuál continúa, o pon `workspace: isolated-worktree`"
                + " para empezar un worktree nuevo");
  }

  @Test
  void agentsChooseTheirModelAndOnlyClaudeCodeRunsForNow() {
    Parsed parsed =
        parse(
            """
            id: modelos
            agents:
              rapido:
                prompt: hola
                model: claude-haiku-4-5
              listo:
                prompt: hola
                model: opus
                provider: claude-code
              otro:
                prompt: hola
                provider: codex
                tools: [Read]
                limits:
                  maxTurns: 5
                  maxBudgetUsd: 1
              futuro:
                prompt: hola
                provider: opencode
              google:
                prompt: hola
                provider: antigravity
                limits:
                  maxTurns: 3
              viejo:
                prompt: hola
                provider: gemini
              raro:
                prompt: hola
                provider: gpt
                model: "con espacios"
            stages:
              - id: a
                type: agent
                agent: rapido
              - id: b
                type: agent
                agent: listo
              - id: c
                type: agent
                agent: otro
              - id: d
                type: agent
                agent: raro
              - id: e
                type: agent
                agent: futuro
              - id: f
                type: agent
                agent: google
              - id: g
                type: agent
                agent: viejo
            """);
    WorkflowDefinition definition = parsed.definition();
    assertThat(definition.agent("rapido").orElseThrow().model()).isEqualTo("claude-haiku-4-5");
    assertThat(definition.agent("rapido").orElseThrow().provider()).isEqualTo("claude-code");
    assertThat(definition.agent("listo").orElseThrow().model()).isEqualTo("opus");
    AgentDefinition codex = definition.agent("otro").orElseThrow();
    assertThat(codex.provider()).isEqualTo("codex");
    assertThat(codex.maxTurns()).isNull();
    assertThat(codex.maxBudgetUsd()).isEqualByComparingTo("1");
    assertThat(messages(parsed, Severity.WARNING))
        .containsExactly(
            "Codex no admite una lista de herramientas: se ignora. Lo que puede hacer lo fija"
                + " `permissionMode` (`plan` es solo lectura)",
            "Codex no admite `maxTurns`: se ignora. Acota el agente con `maxBudgetUsd` o"
                + " `timeoutMinutes`",
            "Antigravity CLI no admite `maxTurns`: se ignora. Acota el agente con `maxBudgetUsd` o"
                + " `timeoutMinutes`");
    assertThat(messages(parsed, Severity.UNSUPPORTED))
        .containsExactly(
            "El proveedor `opencode` todavía no se ejecuta. Por ahora solo `claude-code`, `codex`"
                + " y `antigravity`");
    assertThat(messages(parsed, Severity.ERROR))
        .containsExactly(
            "Gemini CLI se ha retirado: usa `antigravity` (Antigravity CLI), que lo sustituye",
            "Proveedor `gpt` desconocido. Admite: claude-code, antigravity, codex, opencode",
            "`con espacios` no vale como modelo: escribe su nombre o su alias, p. ej."
                + " `claude-sonnet-4-5` o `opus`");
  }

  @Test
  void unreadableYamlPointsAtTheProblem() {
    Parsed parsed =
        parse(
            """
            id: roto
            stages:
              - id: a
                type: agent
               prompt: mal sangrado
            """);
    assertThat(parsed.definition()).isNull();
    Problem problem = errors(parsed).getFirst();
    assertThat(problem.message()).startsWith("El YAML no se puede leer");
    assertThat(problem.line()).isEqualTo(5);
  }

  @Test
  void emptyAndMultipleDocumentsAreRejected() {
    assertThat(errors(parse("")).getFirst().message()).startsWith("El documento está vacío");
    assertThat(errors(parse("id: a1\n---\nid: b1\n")).getFirst().message())
        .contains("más de un documento");
  }

  @Test
  void unknownKeysSuggestTheRightOne() {
    Parsed parsed =
        parse(
            """
            id: typo
            stages:
              - id: a
                type: agent
                prompt: hola
              - id: b
                type: agent
                prompt: adiós
                dependOn: [a]
            """);
    Problem problem = errors(parsed).getFirst();
    assertThat(problem.message())
        .isEqualTo("Clave `dependOn` desconocida; ¿quisiste decir `dependsOn`?");
    assertThat(problem.path()).isEqualTo("stages[1].dependOn");
    assertThat(problem.line()).isEqualTo(9);
    assertThat(problem.column()).isEqualTo(5);
  }

  @Test
  void dependenciesMustExistAndNotPointToThemselves() {
    Parsed parsed =
        parse(
            """
            id: deps
            stages:
              - id: plan
                type: agent
                prompt: p
              - id: build
                type: agent
                prompt: b
                dependsOn: [plna, build]
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .containsExactly(
            "No hay ninguna fase `plna`; ¿quisiste decir `plan`?",
            "La fase `build` no puede depender de sí misma");
    assertThat(errors(parsed).getFirst().line()).isEqualTo(9);
  }

  @Test
  void cyclesShowTheirPath() {
    Parsed parsed =
        parse(
            """
            id: ciclo
            stages:
              - id: a
                type: agent
                prompt: a
                dependsOn: [c]
              - id: b
                type: agent
                prompt: b
                dependsOn: [a]
                workspace: isolated-worktree
              - id: c
                type: agent
                prompt: c
                dependsOn: [b]
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .containsExactly("Las dependencias forman un ciclo: a → c → b → a");
  }

  @Test
  void stageIdsAreUnique() {
    Parsed parsed =
        parse(
            """
            id: dup
            stages:
              - id: a
                type: agent
                prompt: uno
              - id: a
                type: agent
                prompt: dos
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .containsExactly("Ya hay otra fase con id `a` (línea 3)");
  }

  @Test
  void agentsMustExistAndSomeoneMustWriteThePrompt() {
    Parsed parsed =
        parse(
            """
            id: agentes
            agents:
              reviewer:
                tools: [Read]
              unused:
                prompt: nadie me usa
            stages:
              - id: a
                type: agent
                agent: reveiwer
              - id: b
                type: agent
                agent: reviewer
                dependsOn: [a]
              - id: c
                type: agent
                dependsOn: [b]
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .containsExactly(
            "No hay ningún agente `reveiwer` en `agents`; ¿quisiste decir `reviewer`?",
            "La fase `b` no tiene prompt: escríbelo en la fase o en el agente `reviewer`",
            "La fase `c` necesita un `prompt` o un `agent` que lo tenga");
    assertThat(messages(parsed, Severity.WARNING))
        .containsExactly("Ninguna fase usa el agente `unused`");
  }

  @Test
  void promptVariablesAreCheckedWhereTheyAre() {
    Parsed parsed =
        parse(
            """
            id: variables
            inputs:
              issue:
                type: string
            stages:
              - id: a
                type: agent
                prompt: |
                  Resuelve {{inputs.issue}} de {{workItem.title}}.
                  Contexto: {{inputs.isue}} y {{workitem.key}}
                  Plan: {{stages.plan.summary}}
            """);
    List<Problem> errors = errors(parsed);
    assertThat(errors)
        .extracting(Problem::message)
        .containsExactly(
            "`{{inputs.isue}}` usa un dato que no está en `inputs`; ¿quisiste decir `issue`?",
            "Variable `{{workitem.key}}` desconocida; ¿quisiste decir `workItem.key`?. Admite:"
                + " workItem.key, workItem.title, workItem.description, workItem.type,"
                + " workItem.externalRef, project.key, project.name, project.slug,"
                + " inputs.<nombre> y stages.<fase>.output.<campo>",
            "`{{stages.plan.summary}}` no es un dato de otra fase: usa"
                + " `{{stages.<fase>.output.<campo>}}`, `{{stages.<fase>.<hijo>.output.<campo>}}`,"
                + " `{{stages.<fase>.status}}` o `{{stages.<fase>.exitCode}}`");
    assertThat(errors.get(0).line()).isEqualTo(10);
    assertThat(errors.get(0).column()).isEqualTo(17);
    assertThat(errors.get(1).column()).isEqualTo(35);
    assertThat(errors.get(2).line()).isEqualTo(11);
    assertThat(errors.get(2).column()).isEqualTo(13);
    assertThat(messages(parsed, Severity.UNSUPPORTED)).isEmpty();
  }

  /** Una especificación con su salida en la fase, un plan que la lee y una revisión en paralelo. */
  private static final String SPEC_PLAN =
      """
      id: especificar
      agents:
        analista:
          prompt: Especifica {{workItem.title}}
          output:
            type: object
            properties:
              borrador:
                type: string
        planificador:
          prompt: "Planifica a partir de: {{stages.spec.output.summary}}"
        revisor:
          prompt: Revisa
          output:
            type: object
            properties:
              hasBlockingFindings:
                type: boolean
      stages:
        - id: spec
          type: agent
          agent: analista
          outputSchema:
            type: object
            properties:
              summary:
                type: string
              risks:
                type: array
                items:
                  type: string
        - id: externo
          type: agent
          prompt: Usa el schema del repositorio
          outputSchema: schemas/externo.json
        - id: tests
          type: command
          command: make test
          dependsOn: [spec]
        - id: review
          type: parallel
          dependsOn: [tests]
          children:
            - agent: revisor
        - id: plan
          type: agent
          agent: planificador
          dependsOn: [review, externo]
          workspaceFrom: review
        - id: resumen
          type: agent
          dependsOn: [plan]
          condition: spec.summary != null && externo.loQueSea == 'x'
          prompt: |
            Riesgos: {{stages.spec.output.risks}}
            Tests: {{stages.tests.status}} ({{stages.tests.exitCode}})
            Bloqueos: {{stages.review.revisor.output.hasBlockingFindings}}
            Externo: {{stages.externo.output.cualquiera}}
      """;

  @Test
  void aStageOutputSchemaWinsOverItsAgentsAndPromptsReadOtherStages() {
    Parsed parsed = parse(SPEC_PLAN);
    assertThat(parsed.validation().problems()).isEmpty();
    assertThat(parsed.validation().publishable()).isTrue();
    StageDefinition spec = parsed.definition().stage("spec").orElseThrow();
    assertThat(AgentDefinition.fieldsOf(spec.outputSchema()))
        .containsExactly(
            java.util.Map.entry("summary", "string"), java.util.Map.entry("risks", "array"));
    assertThat(spec.outputSchemaJson()).contains("\"summary\"").doesNotContain("borrador");
    // ES-C: la salida pide también los supuestos, aunque el schema no los declare.
    assertThat(spec.outputSchemaJson())
        .contains("\"assumptions\":{")
        .contains("\"items\":{\"type\":\"string\"}");
    assertThat(AgentDefinition.fieldsOf(spec.outputSchema())).doesNotContainKey("assumptions");
    StageDefinition externo = parsed.definition().stage("externo").orElseThrow();
    assertThat(externo.outputSchemaPath()).isEqualTo("schemas/externo.json");
    assertThat(externo.outputSchemaJson()).isEqualTo("{\"$ref\":\"schemas/externo.json\"}");

    // Lo que lee cada prompt de otras fases, también el de su agente.
    WorkflowDefinition definition = parsed.definition();
    assertThat(definition.reads("plan")).containsExactly("spec.output.summary");
    assertThat(definition.reads("resumen"))
        .containsExactly(
            "spec.output.risks",
            "tests.status",
            "tests.exitCode",
            "review.revisor.output.hasBlockingFindings",
            "externo.output.cualquiera");
    assertThat(definition.reads("spec")).isEmpty();
    assertThat(definition.reads("no-existe")).isEmpty();
  }

  @Test
  void eachWrongStageVariableSaysWhy() {
    assertStageVariable(
        "{{stages.spec.output.borrador}}",
        "`{{stages.spec.output.borrador}}`: El `outputSchema` de la fase `spec` no tiene el campo"
            + " `borrador`");
    assertStageVariable(
        "{{stages.resumen.status}}",
        "`{{stages.resumen.status}}`: `resumen` no es una dependencia de `resumen`: un prompt"
            + " solo lee fases que han terminado antes (ponla en `dependsOn`)");
    assertStageVariable(
        "{{stages.nadie.output.x}}", "`{{stages.nadie.output.x}}`: no hay ninguna fase `nadie`");
    assertStageVariable(
        "{{stages.review.output.hasBlockingFindings}}",
        "`{{stages.review.output.hasBlockingFindings}}`: `review` es `parallel` y cada hijo"
            + " devuelve su salida; usa `{{stages.review.<hijo>.output.hasBlockingFindings}}`");
    assertStageVariable(
        "{{stages.review.otro.output.x}}",
        "`{{stages.review.otro.output.x}}`: La fase `review` no tiene ningún hijo `otro`");
    assertStageVariable(
        "{{stages.plan.output.x}}",
        "`{{stages.plan.output.x}}`: `plan` no devuelve salida estructurada: declara `output` en"
            + " su agente u `outputSchema` en la fase para leer `x`");
    assertStageVariable(
        "{{stages.spec.exitCode}}",
        "`{{stages.spec.exitCode}}`: Solo las fases `command` tienen `exitCode`; `spec` es"
            + " `agent`");
  }

  private static void assertStageVariable(String variable, String message) {
    Parsed parsed =
        parse(SPEC_PLAN.replace("{{stages.tests.status}}", "{{stages.tests.status}} " + variable));
    assertThat(errors(parsed))
        .as(variable)
        .singleElement()
        .satisfies(
            p -> {
              assertThat(p.message()).isEqualTo(message);
              assertThat(p.path()).isEqualTo("stages.resumen.prompt");
            });
  }

  @Test
  void anAgentPromptIsCheckedFromEveryStageThatUsesIt() {
    Parsed parsed =
        parse(
            SPEC_PLAN
                + """
                  - id: suelto
                    type: agent
                    agent: planificador
                """);
    assertThat(errors(parsed))
        .singleElement()
        .satisfies(
            p -> {
              assertThat(p.path()).isEqualTo("agents.planificador.prompt");
              assertThat(p.message())
                  .isEqualTo(
                      "`{{stages.spec.output.summary}}`: `spec` no es una dependencia de"
                          + " `suelto`: un prompt solo lee fases que han terminado antes (ponla"
                          + " en `dependsOn`)");
            });
  }

  @Test
  void anOutputSchemaIsInlineOrARepositoryPathOnAgentStages() {
    Parsed parsed =
        parse(
            """
            id: schemas
            stages:
              - id: fuera
                type: agent
                prompt: a
                outputSchema: ../secretos.json
              - id: absoluta
                type: agent
                prompt: a
                outputSchema: /etc/schema.json
              - id: sin-campos
                type: agent
                prompt: a
                outputSchema:
                  type: object
              - id: lista
                type: agent
                prompt: a
                outputSchema: [ok]
              - id: comando
                type: command
                command: make
                outputSchema: schemas/x.json
              - id: paralela
                type: parallel
                outputSchema: schemas/x.json
                children:
                  - agent: r
            agents:
              r:
                prompt: r
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .containsExactly(
            "`outputSchema: ../secretos.json` tiene que ser una ruta dentro del repositorio, p. ej."
                + " `schemas/spec.json`",
            "`outputSchema: /etc/schema.json` tiene que ser una ruta dentro del repositorio, p. ej."
                + " `schemas/spec.json`",
            "A `outputSchema` le faltan sus campos en `properties`, p. ej. `outputSchema: {type:"
                + " object, properties: {hasBlockingFindings: {type: boolean}}}`",
            "`outputSchema` debe ser un JSON Schema de un objeto o la ruta de un fichero del"
                + " repositorio, p. ej. `outputSchema: {type: object, properties:"
                + " {hasBlockingFindings: {type: boolean}}}`",
            "`outputSchema` solo vale en fases `agent`",
            "`outputSchema` solo vale en fases `agent`: en una `parallel`, declara `output` en el"
                + " agente de cada hijo");
  }

  @Test
  void aStageDeclaresWhatSkynetChecksInItsWorktree() {
    Parsed parsed =
        parse(
            """
            id: verificada
            stages:
              - id: spec
                type: agent
                prompt: Especifica
                artifacts: [docs/spec.md, "openspec/**/*.md"]
                checks: [diff, commit, scope, {command: npm run lint}, tests]
                scope: ["docs/**", openspec/**]
              - id: verify
                type: verification
                dependsOn: [spec]
                checks: [tests]
            """);
    assertThat(parsed.validation().problems()).isEmpty();
    StageDefinition spec = parsed.definition().stage("spec").orElseThrow();
    assertThat(spec.checks())
        .containsExactly(
            VerificationCheck.withPaths("artifacts", List.of("docs/spec.md", "openspec/**/*.md")),
            VerificationCheck.named("diff"),
            VerificationCheck.named("commit"),
            VerificationCheck.withPaths("scope", List.of("docs/**", "openspec/**")),
            VerificationCheck.command("npm run lint"),
            VerificationCheck.named("tests"),
            VerificationCheck.named("tests-intact"));
    assertThat(spec.verified()).isTrue();
    assertThat(spec.runsTests()).isTrue();
    StageDefinition verify = parsed.definition().stage("verify").orElseThrow();
    assertThat(verify.checks())
        .containsExactly(VerificationCheck.named("tests"), VerificationCheck.named("tests-intact"));
    assertThat(parsed.definition().stage("verify").orElseThrow().type().executable()).isTrue();
  }

  @Test
  void specChecksTheProposalOrTheFileItNames() {
    Parsed parsed =
        parse(
            """
            id: con-spec
            stages:
              - id: spec
                type: agent
                prompt: Especifica
                checks: [spec]
              - id: otra
                type: agent
                prompt: Especifica otra
                dependsOn: [spec]
                checks: [{spec: docs/propuesta.md}]
              - id: mal
                type: agent
                prompt: Mal
                dependsOn: [otra]
                checks: [{spec: "../fuera.md"}]
            """);
    assertThat(parsed.definition().stage("spec").orElseThrow().checks())
        .contains(VerificationCheck.withPaths("spec", List.of("openspec/proposal.md")));
    assertThat(parsed.definition().stage("otra").orElseThrow().checks())
        .contains(VerificationCheck.withPaths("spec", List.of("docs/propuesta.md")));
    assertThat(messages(parsed, Severity.ERROR))
        .containsExactly(
            "`spec` es un fichero del repositorio, sin `*`, `..` ni `/` delante, p. ej."
                + " `spec: openspec/proposal.md`");
  }

  @Test
  void theRiskAtTheRootAddsLevelTwoPathsAndPatterns() {
    Parsed parsed =
        parse(
            """
            id: con-riesgo
            risk:
              paths: [infra/**, "**/billing/**"]
              patterns: ['\\bfeature_flag\\b']
            stages:
              - id: implementar
                type: agent
                prompt: Implementa
            """);
    assertThat(messages(parsed, Severity.ERROR)).isEmpty();
    assertThat(parsed.definition().risk())
        .isEqualTo(
            new RiskSpec(List.of("infra/**", "**/billing/**"), List.of("\\bfeature_flag\\b")));
    assertThat(
            parse(
                    """
                    id: sin-riesgo
                    stages:
                      - id: implementar
                        type: agent
                        prompt: Implementa
                    """)
                .definition()
                .risk())
        .isEqualTo(RiskSpec.NONE);

    Parsed wrong =
        parse(
            """
            id: mal
            risk:
              patterns: ['(sin cerrar']
              levels: [3]
            stages:
              - id: implementar
                type: agent
                prompt: Implementa
            """);
    assertThat(errors(wrong)).extracting(Problem::path).contains("risk.patterns[0]");
    assertThat(errors(wrong)).anySatisfy(p -> assertThat(p.message()).contains("levels"));
  }

  @Test
  void workItemTypesSayWhatTheWorkflowIsFor() {
    Parsed parsed =
        parse(
            """
            id: para-bugs
            workItemTypes: [BUG, INCIDENT]
            stages:
              - id: corregir
                type: agent
                prompt: Corrige
            """);
    assertThat(messages(parsed, Severity.ERROR)).isEmpty();
    assertThat(parsed.definition().workItemTypes())
        .containsExactly(WorkItemType.BUG, WorkItemType.INCIDENT);
    assertThat(parsed.definition().suits(WorkItemType.BUG)).isTrue();
    assertThat(parsed.definition().suits(WorkItemType.FEATURE)).isFalse();

    Parsed any =
        parse(
            """
            id: para-todo
            stages:
              - id: hacer
                type: agent
                prompt: Hazlo
            """);
    assertThat(any.definition().workItemTypes()).isEmpty();
    assertThat(any.definition().suits(WorkItemType.SECURITY_REVIEW)).isTrue();
  }

  @Test
  void wrongWorkItemTypesAreReported() {
    Parsed wrong =
        parse(
            """
            id: mal
            workItemTypes: [BUGG, BUG, BUG]
            stages:
              - id: corregir
                type: agent
                prompt: Corrige
            """);
    assertThat(errors(wrong)).extracting(Problem::path).containsExactly("workItemTypes[0]");
    assertThat(errors(wrong).get(0).message())
        .startsWith("Tipo de trabajo `BUGG` desconocido")
        .contains("BUG");
    assertThat(messages(wrong, Severity.WARNING)).contains("`BUG` está repetido");
    assertThat(wrong.definition().workItemTypes()).containsExactly(WorkItemType.BUG);

    Parsed scalar =
        parse(
            """
            id: mal
            workItemTypes: BUG
            stages:
              - id: corregir
                type: agent
                prompt: Corrige
            """);
    assertThat(errors(scalar))
        .anySatisfy(p -> assertThat(p.message()).startsWith("`workItemTypes` debe ser una lista"));

    Parsed empty =
        parse(
            """
            id: vacia
            workItemTypes: []
            stages:
              - id: corregir
                type: agent
                prompt: Corrige
            """);
    assertThat(errors(empty)).isEmpty();
    assertThat(messages(empty, Severity.WARNING))
        .anySatisfy(m -> assertThat(m).startsWith("`workItemTypes` está vacía"));
  }

  @Test
  void protectedPathsAndTestsIntactBecomeChecks() {
    Parsed parsed =
        parse(
            """
            id: protegida
            protected: [docs/tests/**]
            agents:
              revisor:
                prompt: Revisa
            stages:
              - id: implementar
                type: agent
                prompt: Implementa
                checks: [tests, diff]
                protected: [".github/workflows/**", docs/tests/**]
              - id: borrar
                type: agent
                prompt: Borra el módulo viejo y sus tests
                dependsOn: [implementar]
                checks: [tests]
                allowTestRemoval: true
              - id: revisar
                type: parallel
                dependsOn: [borrar]
                children:
                  - agent: revisor
              - id: tests
                type: command
                dependsOn: [revisar]
                command: make test
                protected: [src/**]
            """);
    assertThat(messages(parsed, Severity.ERROR)).isEmpty();
    assertThat(messages(parsed, Severity.WARNING))
        .contains(
            "`protected` solo vale en fases `agent` o `parallel`: las demás no tienen un agente"
                + " que cambie el worktree");
    WorkflowDefinition definition = parsed.definition();
    assertThat(definition.stage("implementar").orElseThrow().checks())
        .containsExactly(
            VerificationCheck.named("tests"),
            VerificationCheck.named("tests-intact"),
            VerificationCheck.named("diff"),
            VerificationCheck.withPaths(
                "protected", List.of("docs/tests/**", ".github/workflows/**")));
    assertThat(definition.stage("borrar").orElseThrow().checks())
        .containsExactly(
            VerificationCheck.named("tests"),
            VerificationCheck.withPaths("protected", List.of("docs/tests/**")));
    assertThat(definition.stage("revisar").orElseThrow().checks())
        .containsExactly(VerificationCheck.withPaths("protected", List.of("docs/tests/**")));
    assertThat(definition.stage("tests").orElseThrow().checks()).isEmpty();
  }

  @Test
  void aJudgeReadsItsAgentsRubricThresholdAndFixRounds() {
    Parsed parsed =
        parse(
            """
            id: juzgada
            agents:
              dev:
                prompt: Implementa
              juez-calidad:
                provider: codex
              juez-seguridad:
                provider: codex
                model: gpt-5.1
            stages:
              - id: implementar
                type: agent
                agent: dev
              - id: juzgar
                type: verification
                dependsOn: [implementar]
                checks: [tests]
                judge:
                  agents:
                    - {agent: juez-calidad, lens: correctness}
                    - {agent: juez-seguridad, lens: security}
                  rubric:
                    - {id: resuelve, text: "Resuelve la tarea", weight: 3, required: true}
                    - {id: tests, text: "Los tests cubren el cambio"}
                  threshold: 4
                fix: implementar
                maxRounds: 3
              - id: entregar
                type: agent
                agent: dev
                dependsOn: [juzgar]
                condition: juzgar.passed == true && juzgar.score >= 4 && juzgar.criteria.tests.score > 2
                prompt: "Nota {{stages.juzgar.output.score}}: {{stages.juzgar.output.findings}}"
            """);
    assertThat(messages(parsed, Severity.ERROR)).isEmpty();
    assertThat(messages(parsed, Severity.WARNING)).isEmpty();
    JudgeSpec judge = parsed.definition().stage("juzgar").orElseThrow().judge();
    assertThat(judge.agents())
        .containsExactly(
            new JudgeSpec.Judge("juez-calidad", "correctness"),
            new JudgeSpec.Judge("juez-seguridad", "security"));
    assertThat(judge.criteria())
        .containsExactly(
            new JudgeSpec.Criterion("resuelve", "Resuelve la tarea", 3, true),
            new JudgeSpec.Criterion("tests", "Los tests cubren el cambio", 1, false));
    assertThat(judge.threshold()).isEqualByComparingTo("4");
    assertThat(judge.fix()).isEqualTo("implementar");
    assertThat(judge.maxRounds()).isEqualTo(3);
  }

  @Test
  void aJudgeWithoutRubricOrChecksUsesTheDefaultsAndProtectsItsRubricFile() {
    Parsed parsed =
        parse(
            """
            id: juzgada
            agents:
              juez:
                provider: codex
            stages:
              - id: implementar
                type: agent
                prompt: Implementa
              - id: juzgar
                type: verification
                dependsOn: [implementar]
                judge:
                  agents: [juez]
              - id: otra
                type: verification
                dependsOn: [implementar]
                judge:
                  agents: [juez]
                  rubricFile: .skynet/rubrica.md
            """);
    assertThat(messages(parsed, Severity.ERROR)).isEmpty();
    WorkflowDefinition definition = parsed.definition();
    JudgeSpec judge = definition.stage("juzgar").orElseThrow().judge();
    assertThat(judge.criteria()).isEqualTo(JudgeSpec.DEFAULT_RUBRIC);
    assertThat(judge.threshold()).isEqualByComparingTo("3.5");
    assertThat(judge.fix()).isNull();
    assertThat(definition.stage("otra").orElseThrow().judge().criteria()).isEmpty();
    // La rúbrica y los criterios del repositorio (ES-B) quedan protegidos en las fases de agente.
    assertThat(definition.stage("implementar").orElseThrow().checks())
        .contains(
            VerificationCheck.withPaths(
                "protected", List.of(".skynet/rubrica.md", ".skynet/review.md", "REVIEW.md")));
  }

  @Test
  void withoutAJudgeTheReviewCriteriaAreNotProtected() {
    Parsed parsed =
        parse(
            """
            id: sin-juez
            stages:
              - id: implementar
                type: agent
                prompt: Implementa
            """);
    assertThat(messages(parsed, Severity.ERROR)).isEmpty();
    assertThat(parsed.definition().stage("implementar").orElseThrow().checks())
        .noneMatch(c -> c.name().equals("protected"));
  }

  @Test
  void aWrongJudgeSaysWhy() {
    Parsed parsed =
        parse(
            """
            id: juez-mal
            agents:
              juez:
                prompt: Juzga
            stages:
              - id: implementar
                type: agent
                prompt: Implementa
                judge:
                  agents: [juez]
              - id: comando
                type: command
                command: make
              - id: juzgar
                type: verification
                dependsOn: [implementar]
                judge:
                  agents: [juez, juez, nadie, {agent: juez2, lens: estilo}]
                  rubric:
                    - {id: Mal, text: "x"}
                    - {id: tests}
                  rubricFile: ../fuera.md
                  threshold: 7
                fix: comando
              - id: otro
                type: verification
                dependsOn: [implementar]
                checks: [tests]
                fix: implementar
              - id: tercero
                type: verification
                dependsOn: [implementar]
                maxRounds: 2
                judge:
                  agents: [juez]
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .contains(
            "`judge` solo vale en fases `type: verification`; esta es `agent`",
            "`juez` ya es juez de esta fase: cada agente juzga una vez por ronda",
            "No hay ningún agente `nadie` en `agents`",
            "`lens: estilo` no se conoce. Admite: correctness, security, performance, reproduce,"
                + " completeness",
            "`Mal` no vale como id de criterio: usa minúsculas, números, - y _ empezando por una"
                + " letra",
            "A este criterio le falta `text`: `{id: tests, text: \"Los tests cubren el cambio\"}`",
            "`rubricFile: ../fuera.md` tiene que ser una ruta dentro del repositorio, p. ej."
                + " `.skynet/rubricas/backend.md`",
            "`stages.juzgar.judge.threshold` debe estar entre 1 y 5",
            "`comando` es una fase `command`: lo que suspende el juez lo corrige el agente de una"
                + " fase `agent`",
            "`fix` solo vale en fases `type: github-check` o en una `verification` con `judge` o"
                + " `guide`;"
                + " esta es `verification`",
            "`maxRounds` son las rondas de corrección: sin `fix` no hay ninguna");
  }

  @Test
  void aJudgeAsIndependentAsTheAuthorIsAWarning() {
    Parsed parsed =
        parse(
            """
            id: juez-igual
            agents:
              dev:
                prompt: Implementa
                provider: codex
              juez:
                provider: codex
              otro:
                fallback: {provider: codex}
            stages:
              - id: implementar
                type: agent
                agent: dev
              - id: juzgar
                type: verification
                dependsOn: [implementar]
                judge:
                  agents: [juez, otro]
                fix: implementar
            """);
    assertThat(messages(parsed, Severity.ERROR)).isEmpty();
    assertThat(messages(parsed, Severity.WARNING))
        .contains(
            "El juez `juez` usa el mismo modelo que `implementar`: es menos independiente. Mejor"
                + " otro proveedor u otro modelo",
            "La reserva del juez `otro` es `codex`, el proveedor de `implementar`: si se queda sin"
                + " cuota, esperará en vez de cambiar a ella",
            "Hay 2 jueces sin lente mirando lo mismo: dan más con lentes distintas, p. ej. `{agent:"
                + " juez-calidad, lens: correctness}` y `{agent: juez-seguridad, lens: security}`");
  }

  @Test
  void aJudgeCanRefuteItsBlockingFindings() {
    Parsed parsed =
        parse(
            """
            id: juez-refuta
            agents:
              juez:
                provider: codex
              esceptico:
                provider: antigravity
            stages:
              - id: implementar
                type: agent
                prompt: Implementa
              - id: juzgar
                type: verification
                dependsOn: [implementar]
                judge:
                  agents: [{agent: juez, lens: correctness}]
                  refute: 3
                  refuteAgent: esceptico
                fix: implementar
              - id: sin
                type: verification
                dependsOn: [implementar]
                judge:
                  agents: [{agent: juez, lens: correctness}]
            """);
    assertThat(messages(parsed, Severity.ERROR)).isEmpty();
    assertThat(messages(parsed, Severity.WARNING)).isEmpty();
    JudgeSpec judge = parsed.definition().stage("juzgar").orElseThrow().judge();
    assertThat(judge.refute()).isEqualTo(3);
    assertThat(judge.skeptic()).isEqualTo("esceptico");
    JudgeSpec plain = parsed.definition().stage("sin").orElseThrow().judge();
    assertThat(plain.refute()).isZero();
    assertThat(plain.skeptic()).isEqualTo("juez");
  }

  @Test
  void aWrongRefuteSaysWhy() {
    Parsed parsed =
        parse(
            """
            id: juez-refuta-mal
            agents:
              juez:
                provider: codex
            stages:
              - id: implementar
                type: agent
                prompt: Implementa
              - id: juzgar
                type: verification
                dependsOn: [implementar]
                judge:
                  agents: [{agent: juez, lens: correctness}]
                  refute: 9
                  refuteAgent: nadie
              - id: otro
                type: verification
                dependsOn: [implementar]
                judge:
                  agents: [{agent: juez, lens: correctness}]
                  refuteAgent: juez
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .contains(
            "`stages.juzgar.judge.refute` debe estar entre 0 y 5",
            "No hay ningún agente `nadie` en `agents`");
    assertThat(messages(parsed, Severity.WARNING))
        .contains(
            "`refuteAgent` no se usa sin `refute`: pon cuántos escépticos, p. ej. `refute: 2`");
  }

  @Test
  void theJudgeAndTheGateFollowTheRiskOfTheChange() {
    Parsed parsed =
        parse(
            """
            id: segun-riesgo
            agents:
              juez:
                provider: codex
            stages:
              - id: implementar
                type: agent
                prompt: Implementa
              - id: juzgar
                type: verification
                dependsOn: [implementar]
                judge:
                  agents: [juez]
                  minRisk: 1
                  refute: 2
                  refuteMinRisk: 2
              - id: aprobar
                type: human-approval
                dependsOn: [juzgar]
                action: Fusionar
                autoApprove: true
              - id: aprobar-poco
                type: human-approval
                dependsOn: [juzgar]
                action: Fusionar
                autoApprove: {maxRisk: 0, maxLines: 50}
              - id: preguntar
                type: human-approval
                dependsOn: [juzgar]
                action: Fusionar
                autoApprove: false
            """);
    assertThat(messages(parsed, Severity.ERROR)).isEmpty();
    JudgeSpec judge = parsed.definition().stage("juzgar").orElseThrow().judge();
    assertThat(judge.minRisk()).isEqualTo(1);
    assertThat(judge.refuteMinRisk()).isEqualTo(2);
    assertThat(judge.skipsAt(0)).isTrue();
    assertThat(judge.skipsAt(1)).isFalse();
    assertThat(judge.skipsAt(null)).isFalse();
    assertThat(judge.refutesAt(1)).isFalse();
    assertThat(judge.refutesAt(2)).isTrue();
    assertThat(judge.refutesAt(null)).isTrue();
    assertThat(parsed.definition().stage("aprobar").orElseThrow().approval().autoApprove())
        .isEqualTo(new StageDefinition.AutoApprove(1, 400));
    assertThat(parsed.definition().stage("aprobar-poco").orElseThrow().approval().autoApprove())
        .isEqualTo(new StageDefinition.AutoApprove(0, 50));
    assertThat(parsed.definition().stage("preguntar").orElseThrow().approval().autoApprove())
        .isNull();
  }

  @Test
  void aWrongRiskSettingSaysWhy() {
    Parsed parsed =
        parse(
            """
            id: segun-riesgo-mal
            agents:
              juez:
                provider: codex
            stages:
              - id: implementar
                type: agent
                prompt: Implementa
                autoApprove: true
              - id: juzgar
                type: verification
                dependsOn: [implementar]
                judge:
                  agents: [juez]
                  minRisk: 3
                  refuteMinRisk: 1
              - id: aprobar
                type: human-approval
                dependsOn: [juzgar]
                action: Fusionar
                autoApprove: {maxRisk: 2, otra: 1}
              - id: aprobar-texto
                type: human-approval
                dependsOn: [juzgar]
                action: Fusionar
                autoApprove: siempre
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .contains(
            "`stages.juzgar.judge.minRisk` debe estar entre 0 y 2",
            "`stages.aprobar.autoApprove.maxRisk` debe estar entre 0 y 1",
            "`autoApprove` es `true` o `{maxRisk: 1, maxLines: 400}`: cuándo se aprueba sola la"
                + " puerta",
            "`autoApprove` solo vale en fases `type: human-approval`; esta es `agent`");
    assertThat(messages(parsed, Severity.WARNING))
        .contains(
            "`refuteMinRisk` no se usa sin `refute`: pon cuántos escépticos, p. ej. `refute: 2`");
  }

  @Test
  void aGuideRunsAsAStageWithItsFixRounds() {
    Parsed parsed =
        parse(
            """
            id: guia
            agents:
              autor:
                provider: claude-code
              probador:
                provider: claude-code
            stages:
              - id: implementar
                type: agent
                agent: autor
                prompt: Implementa
              - id: guia
                type: verification
                dependsOn: [implementar]
                guide:
                  path: "docs/tests/probar-*.md"
                  agent: probador
                  skip: ["## 4."]
                  ifMissing: skip
                fix: implementar
                maxRounds: 3
            """);
    assertThat(messages(parsed, Severity.ERROR)).isEmpty();
    assertThat(messages(parsed, Severity.WARNING)).isEmpty();
    JudgeSpec judge = parsed.definition().stage("guia").orElseThrow().judge();
    assertThat(judge.isGuide()).isTrue();
    assertThat(judge.agents()).extracting(JudgeSpec.Judge::agent).containsExactly("probador");
    assertThat(judge.criteria()).isEmpty();
    assertThat(judge.fix()).isEqualTo("implementar");
    assertThat(judge.maxRounds()).isEqualTo(3);
    assertThat(judge.guide().paths()).containsExactly("docs/tests/probar-*.md");
    assertThat(judge.guide().skip()).containsExactly("## 4.");
    assertThat(judge.guide().skipIfMissing()).isTrue();
  }

  @Test
  void aWrongGuideSaysWhy() {
    Parsed parsed =
        parse(
            """
            id: guia-mal
            agents:
              juez:
                provider: codex
              lector:
                provider: codex
                permissionMode: plan
            stages:
              - id: implementar
                type: agent
                prompt: Implementa
              - id: sin-ruta
                type: verification
                dependsOn: [implementar]
                guide:
                  agent: nadie
                  ifMissing: quizas
              - id: solo-lee
                type: verification
                dependsOn: [implementar]
                guide:
                  path: docs/tests/*.md
                  agent: lector
              - id: las-dos
                type: verification
                dependsOn: [implementar]
                judge:
                  agents: [juez]
                guide:
                  path: docs/tests/*.md
                  agent: juez
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .contains(
            "A la guía le falta `path`: dónde están, p. ej. `path: \"docs/tests/probar-*.md\"`",
            "`ifMissing: quizas` no se conoce. Admite: fail, skip",
            "No hay ningún agente `nadie` en `agents`",
            "Una fase `verification` lleva `judge` o `guide`, no los dos: ponlos en dos fases, p."
                + " ej. `juzgar` y `guia` detrás");
    assertThat(messages(parsed, Severity.WARNING))
        .contains(
            "`lector` va en `permissionMode: plan` (solo lectura): no podrá ejecutar los pasos de"
                + " la guía. Dale `dontAsk` o `acceptEdits`");
  }

  @Test
  void aConditionReadsOnlyTheDataOfTheJudge() {
    Parsed parsed =
        parse(
            """
            id: juez-datos
            agents:
              juez:
                provider: codex
            stages:
              - id: implementar
                type: agent
                prompt: Implementa
              - id: juzgar
                type: verification
                dependsOn: [implementar]
                judge:
                  agents: [juez]
              - id: a
                type: agent
                prompt: a
                dependsOn: [juzgar]
                condition: juzgar.criteria.nada.score > 3
              - id: b
                type: agent
                prompt: b
                dependsOn: [juzgar]
                condition: juzgar.nota > 3
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .contains(
            "La rúbrica de `juzgar` no tiene el criterio `nada`",
            "`juzgar.nota` no es un dato del juez: usa `juzgar.score`, `juzgar.passed`,"
                + " `juzgar.findings`, `juzgar.judgedSha` o `juzgar.criteria.<id>.score`");
  }

  @Test
  void protectedInsideTheScopeAndContradictionsSayWhy() {
    Parsed parsed =
        parse(
            """
            id: protegida-mal
            stages:
              - id: a
                type: agent
                prompt: a
                checks: [scope, tests-intact]
                scope: ["docs/**"]
                protected: [docs/tests/**, ../fuera]
                allowTestRemoval: true
              - id: b
                type: agent
                prompt: b
                dependsOn: [a]
                checks: [diff]
                allowTestRemoval: true
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .containsExactly(
            "`../fuera` tiene que ser una ruta dentro del repositorio, p. ej. `docs/**`",
            "`allowTestRemoval: true` contradice el check `tests-intact`: quita uno de los dos");
    assertThat(messages(parsed, Severity.WARNING))
        .contains(
            "`docs/tests/**` está en `scope` y en `protected`: gana `protected`, no se puede"
                + " cambiar",
            "`allowTestRemoval` no cambia nada sin el check `tests`");
  }

  @Test
  void eachWrongCheckSaysWhy() {
    Parsed parsed =
        parse(
            """
            id: checks-mal
            inputs:
              cmd:
                type: string
            stages:
              - id: a
                type: agent
                prompt: a
                artifacts: [../fuera.md]
                checks: [test, scope, {run: make}, {command: "make {{inputs.cmd}}"}]
              - id: b
                type: agent
                prompt: b
                dependsOn: [a]
                checks: tests
                artifacts: docs/spec.md
              - id: c
                type: conditional
                dependsOn: [b]
                condition: b.status == "SUCCEEDED"
                checks: [diff]
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .containsExactly(
            "`../fuera.md` tiene que ser una ruta dentro del repositorio, p. ej. `docs/**`",
            "Check `test` desconocido; ¿quisiste decir `tests`?. Admite: tests, diff, commit,"
                + " scope, tests-intact, spec, command: <comando>",
            "El check `scope` necesita la lista `scope` con los ficheros que se pueden cambiar,"
                + " p. ej. `scope: [src/**, docs/**]`",
            "Un check con datos solo puede ser `command: <comando>` o `spec: <fichero>`. Admite:"
                + " tests, diff, commit, scope, tests-intact, spec, command: <comando>",
            "Los comandos no admiten variables `{{...}}`: un dato de entrada podría colar otro"
                + " comando. Escríbelo tal cual",
            "`checks` debe ser una lista, p. ej. `checks: [tests, diff]`",
            "`artifacts` debe ser una lista de rutas, p. ej. `artifacts: [openspec/proposal.md]`",
            "`checks` solo vale en fases `agent`, `command`, `parallel` o `verification`: comprueba"
                + " el worktree que dejan");
  }

  @Test
  void scopeWithoutItsCheckAndRepeatedChecksAreWarnings() {
    Parsed parsed =
        parse(
            """
            id: avisos
            stages:
              - id: a
                type: agent
                prompt: a
                checks: [diff, diff]
                scope: [src/**]
            """);
    assertThat(errors(parsed)).isEmpty();
    assertThat(messages(parsed, Severity.WARNING))
        .containsExactly(
            "`diff` está repetido", "`scope` no se comprueba: añade `scope` a `checks`");
  }

  @Test
  void aVerificationStageOnlyChecksTheWorktreeItInherits() {
    Parsed parsed =
        parse(
            """
            id: nodos
            stages:
              - id: build
                type: command
                command: make
              - id: vacia
                type: verification
                dependsOn: [build]
              - id: hace-cosas
                type: verification
                dependsOn: [build]
                prompt: Revisa
                checks: [tests]
              - id: aislada
                type: verification
                dependsOn: [build]
                workspace: isolated-worktree
                checks: [tests]
              - id: huerfana
                type: verification
                checks: [diff]
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .containsExactly(
            "A esta fase le falta qué comprobar: `artifacts` (ficheros que tienen que existir),"
                + " `checks`, p. ej. `checks: [tests, diff]`, un `judge` o una `guide`",
            "Una fase `verification` no ejecuta nada, solo comprueba el worktree que hereda:"
                + " quita `prompt`",
            "Una fase `verification` comprueba el worktree que hereda: quita `workspace:"
                + " isolated-worktree`",
            "Una fase `verification` comprueba el worktree de la fase de la que depende: ponla"
                + " en `dependsOn` detrás de una fase `agent`, `command` o `parallel`");
  }

  @Test
  void anApprovalGateNamesItsActionRiskAndTheStageThatRevises() {
    Parsed parsed =
        parse(
            """
            id: puertas
            stages:
              - id: spec
                type: agent
                prompt: Especifica
                outputSchema:
                  type: object
                  properties:
                    summary:
                      type: string
              - id: plan
                type: agent
                prompt: Planifica
                dependsOn: [spec]
              - id: aprobar-plan
                type: human-approval
                dependsOn: [plan]
                action: "Aprobar el plan de {{workItem.key}}: {{stages.spec.output.summary}}"
                risk: high
              - id: aprobar-spec
                type: human-approval
                dependsOn: [plan]
                action: Aprobar la especificación
                revise: spec
              - id: implement
                type: agent
                prompt: Implementa
                dependsOn: [aprobar-plan, aprobar-spec]
                workspaceFrom: aprobar-plan
            """);
    assertThat(parsed.validation().problems()).isEmpty();
    assertThat(parsed.validation().publishable()).isTrue();
    WorkflowDefinition definition = parsed.definition();
    StageDefinition gate = definition.stage("aprobar-plan").orElseThrow();
    assertThat(gate.approval())
        .isEqualTo(
            new Approval(
                "Aprobar el plan de {{workItem.key}}: {{stages.spec.output.summary}}",
                Risk.HIGH,
                null));
    assertThat(definition.revise("aprobar-plan")).isEqualTo("plan");
    assertThat(definition.revise("aprobar-spec")).isEqualTo("spec");
    assertThat(definition.stage("aprobar-spec").orElseThrow().approval().risk())
        .isEqualTo(Risk.MEDIUM);
    assertThat(definition.reads("aprobar-plan")).containsExactly("spec.output.summary");
    assertThat(definition.dependents("plan")).containsExactly("aprobar-plan", "aprobar-spec");
  }

  @Test
  void aPullRequestStagePushesTheWorktreeItInheritsAndOpensAPullRequest() {
    Parsed parsed =
        parse(
            """
            id: entrega
            stages:
              - id: implement
                type: agent
                prompt: Implementa
                outputSchema:
                  type: object
                  properties:
                    summary:
                      type: string
              - id: pr
                type: github-pr
                dependsOn: [implement]
                condition: repository.github
                pullRequest:
                  title: "{{workItem.key}}: {{stages.implement.output.summary}}"
                  body: Hecho por Skynet.
                  base: develop
                  draft: true
                  labels: [skynet, skynet]
              - id: sin-bloque
                type: github-pr
                dependsOn: [implement]
            """);
    assertThat(parsed.validation().problems()).isEmpty();
    assertThat(parsed.validation().publishable()).isTrue();
    StageDefinition pr = parsed.definition().stage("pr").orElseThrow();
    assertThat(pr.pullRequest())
        .isEqualTo(
            new PullRequestSpec(
                "{{workItem.key}}: {{stages.implement.output.summary}}",
                "Hecho por Skynet.",
                "develop",
                true,
                List.of("skynet")));
    assertThat(parsed.definition().stage("sin-bloque").orElseThrow().pullRequest())
        .isEqualTo(PullRequestSpec.DEFAULT);
    assertThat(parsed.definition().stage("implement").orElseThrow().pullRequest()).isNull();
  }

  @Test
  void aPullRequestStageNeedsAWorktreeAndOnlyItsOwnFields() {
    Parsed parsed =
        parse(
            """
            id: entrega-mal
            stages:
              - id: implement
                type: agent
                prompt: Implementa
                pullRequest:
                  title: no
              - id: suelta
                type: github-pr
                agent: dev
                pullRequest:
                  base: -f
                  draft: quizá
                  labels: skynet
                  reviewers: [guilu]
              - id: aislada
                type: github-pr
                dependsOn: [implement]
                workspace: isolated-worktree
              - id: mal-condicion
                type: agent
                prompt: Sigue
                dependsOn: [implement]
                condition: repository.gitlab
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .contains(
            "`pullRequest` solo vale en fases `type: github-pr`; esta es `agent`",
            "Una fase `github-pr` sube la rama y abre la PR, no lanza un agente: quita `agent`",
            "`-f` no es un nombre de rama válido",
            "`stages.suelta.pullRequest.draft` debe ser `true` o `false`",
            "`labels` debe ser una lista, p. ej. `labels: [skynet]`",
            "Una fase `github-pr` sube el worktree de la fase de la que depende: ponla en"
                + " `dependsOn` detrás de una fase `agent`, `command` o `parallel`",
            "Una fase `github-pr` sube el worktree que hereda: quita `workspace:"
                + " isolated-worktree`");
    assertThat(messages(parsed, Severity.ERROR))
        .anyMatch(m -> m.startsWith("Clave `reviewers` desconocida"))
        .anyMatch(m -> m.contains("`repository.gitlab` no es un dato del repositorio"));
  }

  @Test
  void aCiStageWaitsForThePullRequestAndIsFixedByTheStageItPushes() {
    Parsed parsed =
        parse(
            """
            id: ci
            stages:
              - id: implement
                type: agent
                prompt: Implementa
              - id: pr
                type: github-pr
                dependsOn: [implement]
              - id: ci
                type: github-check
                dependsOn: [pr]
                required: [test, lint, test]
                ifNoChecks: fail
                fix: implement
                maxRounds: 3
              - id: ci-por-defecto
                type: github-check
                dependsOn: [pr]
                timeout: 10m
            """);
    assertThat(parsed.validation().problems()).isEmpty();
    assertThat(parsed.validation().publishable()).isTrue();
    StageDefinition ci = parsed.definition().stage("ci").orElseThrow();
    assertThat(ci.ci()).isEqualTo(new CiSpec(List.of("test", "lint"), "fail", "implement", 3));
    assertThat(ci.timeout()).isEqualTo(Duration.ofMinutes(60));
    StageDefinition byDefault = parsed.definition().stage("ci-por-defecto").orElseThrow();
    assertThat(byDefault.ci()).isEqualTo(CiSpec.DEFAULT);
    assertThat(byDefault.timeout()).isEqualTo(Duration.ofMinutes(10));
    assertThat(parsed.definition().stage("pr").orElseThrow().ci()).isNull();
  }

  @Test
  void aCiStageNeedsAPullRequestBeforeItAndAnAgentToFixIt() {
    Parsed parsed =
        parse(
            """
            id: ci-mal
            stages:
              - id: implement
                type: agent
                prompt: Implementa
                fix: implement
              - id: tests
                type: command
                dependsOn: [implement]
                command: make test
              - id: pr
                type: github-pr
                dependsOn: [tests]
              - id: sin-pr
                type: github-check
                dependsOn: [implement]
                agent: dev
                maxRounds: 2
              - id: fix-comando
                type: github-check
                dependsOn: [pr]
                fix: tests
                ifNoChecks: quizá
              - id: despues
                type: agent
                prompt: Sigue
                dependsOn: [pr]
              - id: fix-tarde
                type: github-check
                dependsOn: [despues]
                fix: despues
                required: test
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .contains(
            "`fix` solo vale en fases `type: github-check`; esta es `agent`",
            "Una fase `github-check` espera la CI de la PR, no lanza un agente: quita `agent`."
                + " El agente que corrige va en `fix`",
            "`maxRounds` son las rondas de corrección: sin `fix` no hay ninguna",
            "Una fase `github-check` espera la CI de la PR: ponla en `dependsOn` detrás de una"
                + " fase `github-pr`",
            "`tests` es una fase `command`: la CI roja la corrige el agente de una fase `agent`",
            "`ifNoChecks: quizá` no se conoce. Admite: pass, fail",
            "`despues` no va antes de la fase `github-pr`: `fix` tiene que ser la fase cuyo"
                + " worktree se sube a la PR",
            "`required` debe ser una lista de checks, p. ej. `required: [test]`");
  }

  @Test
  void aMergeStageMergesThePullRequestWithTheMethodAndBranchItSays() {
    Parsed parsed =
        parse(
            """
            id: fusion
            stages:
              - id: implement
                type: agent
                prompt: Implementa
              - id: pr
                type: github-pr
                dependsOn: [implement]
              - id: ci
                type: github-check
                dependsOn: [pr]
              - id: aprobar
                type: human-approval
                dependsOn: [ci]
                action: Fusionar la PR
              - id: merge
                type: github-merge
                dependsOn: [aprobar]
                method: rebase
                deleteBranch: false
              - id: merge-por-defecto
                type: github-merge
                dependsOn: [aprobar]
            """);
    assertThat(parsed.validation().problems()).isEmpty();
    assertThat(parsed.validation().publishable()).isTrue();
    StageDefinition merge = parsed.definition().stage("merge").orElseThrow();
    assertThat(merge.merge()).isEqualTo(new MergeSpec("rebase", false));
    assertThat(merge.timeout()).isEqualTo(Duration.ofMinutes(30));
    assertThat(parsed.definition().stage("merge-por-defecto").orElseThrow().merge())
        .isEqualTo(MergeSpec.DEFAULT);
    assertThat(parsed.definition().stage("pr").orElseThrow().merge()).isNull();
  }

  @Test
  void aMergeStageNeedsAPullRequestBeforeItAndAKnownMethod() {
    Parsed parsed =
        parse(
            """
            id: fusion-mal
            stages:
              - id: implement
                type: agent
                prompt: Implementa
                method: squash
              - id: sin-pr
                type: github-merge
                dependsOn: [implement]
                agent: dev
                method: fast-forward
                deleteBranch: quizá
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .contains(
            "`method` solo vale en fases `type: github-merge`; esta es `agent`",
            "Una fase `github-merge` fusiona la PR, no lanza un agente: quita `agent`",
            "`method: fast-forward` no se conoce. Admite: squash, merge, rebase",
            "Una fase `github-merge` fusiona la PR de la ejecución: ponla en `dependsOn` detrás"
                + " de una fase `github-pr` (mejor, detrás de su `github-check` y de una"
                + " `human-approval`)");
    assertThat(messages(parsed, Severity.ERROR)).anyMatch(m -> m.contains("deleteBranch"));
  }

  @Test
  void anApprovalGateOnlyWaitsForADecision() {
    Parsed parsed =
        parse(
            """
            id: puertas-mal
            stages:
              - id: build
                type: command
                command: make
              - id: plan
                type: agent
                prompt: Planifica
              - id: sin-accion
                type: human-approval
                dependsOn: [plan]
              - id: hace-cosas
                type: human-approval
                dependsOn: [plan]
                action: Aprobar
                prompt: Revisa
                risk: altisimo
              - id: corrige-comando
                type: human-approval
                dependsOn: [build]
                action: Aprobar
                revise: build
              - id: corrige-despues
                type: human-approval
                dependsOn: [plan]
                action: "Aprobar {{stages.plan.output.nada}}"
                revise: tarde
              - id: tarde
                type: agent
                prompt: Después
                action: Aprobar
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .containsExactlyInAnyOrder(
            "A esta fase le falta `action`, lo que se pide aprobar, p. ej. `action: Aprobar el"
                + " plan de {{workItem.key}}`",
            "Una fase `human-approval` no ejecuta nada, espera a que alguien decida: quita"
                + " `prompt`",
            "`risk: altisimo` no se conoce. Admite: low, medium, high",
            "`build` es una fase `command`: al pedir cambios, el comentario se manda al agente de"
                + " una fase `agent`",
            "`tarde` no va antes de esta puerta: `revise` tiene que ser una fase de la que"
                + " depende",
            "`action` solo vale en fases `type: human-approval`; esta es `agent`",
            messages(parsed, Severity.ERROR).stream()
                .filter(m -> m.startsWith("`{{stages.plan.output.nada}}`"))
                .findFirst()
                .orElse("falta el error de la variable"));
  }

  @Test
  void aStageWithSeveralAgentDependenciesSaysWhichWorktreeItContinues() {
    String base =
        """
        id: fan-in
        stages:
          - id: back
            type: agent
            prompt: b
          - id: front
            type: agent
            prompt: f
          - id: join
            type: agent
            prompt: j
            dependsOn: [back, front]
        """;
    assertThat(messages(parse(base), Severity.ERROR))
        .containsExactly(
            "La fase `join` depende de varias fases con worktree (back, front): indica con"
                + " `workspaceFrom` cuál continúa, o pon `workspace: isolated-worktree` para"
                + " empezar un worktree nuevo");
    assertThat(errors(parse(base + "    workspaceFrom: back\n"))).isEmpty();
    assertThat(errors(parse(base + "    workspace: isolated-worktree\n"))).isEmpty();
    assertThat(messages(parse(base + "    workspaceFrom: other\n"), Severity.ERROR))
        .containsExactly(
            "`workspaceFrom` tiene que ser una de las fases de `dependsOn`: back, front");
  }

  @Test
  void agentSettingsAreValidated() {
    Parsed parsed =
        parse(
            """
            id: ajustes
            agents:
              dev:
                prompt: hola
                tools: [Read, "rm -rf", Read]
                permissionMode: dontask
                limits:
                  maxTurns: 0
                  maxBudgetUsd: muchos
            stages:
              - id: a
                type: agent
                agent: dev
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .containsExactly(
            "`rm -rf` no parece una herramienta de Claude Code, como `Edit` o `Bash(git:*)`",
            "Modo de permisos `dontask` no admitido; ¿quisiste decir `dontAsk`?. Admite: dontAsk,"
                + " acceptEdits, default, plan",
            "`agents.dev.limits.maxTurns` debe estar entre 1 y 1000",
            "`agents.dev.limits.maxBudgetUsd` debe ser un número");
    assertThat(messages(parsed, Severity.WARNING)).containsExactly("`Read` está repetida");
  }

  static final String ARRAYS =
      """
      id: arrays
      name: Arrays
      version: 1
      agents:
        seguridad:
          prompt: Revisa
          output:
            type: object
            properties:
              findings: {type: array}
              nested:
                type: array
                items:
                  type: object
                  properties:
                    tags: {type: array}
              ok: {type: array, items: {type: string}}
      stages:
        - id: a
          type: agent
          agent: seguridad
      """;

  static final String ARRAYS_MESSAGE =
      "Un `type: array` de `output` necesita `items` con el tipo de sus elementos, p. ej."
          + " `items: {type: string}`: sin él Antigravity rechaza el schema";

  @Test
  void anArrayWithoutItemsCannotBePublishedBecauseAntigravityRejectsIt() {
    Parsed parsed = parse(ARRAYS);

    assertThat(parsed.validation().publishable()).isFalse();
    assertThat(errors(parsed))
        .extracting(Problem::path)
        .containsExactly(
            "agents.seguridad.output.properties.findings.items",
            "agents.seguridad.output.properties.nested.items.properties.tags.items");
    assertThat(messages(parsed, Severity.ERROR)).containsOnly(ARRAYS_MESSAGE);
  }

  @Test
  void aPublishedVersionWithAnArrayWithoutItemsIsStillReadWithAWarning() {
    Parsed parsed = DefinitionParser.parse(ARRAYS, Expectations.published("arrays"));

    assertThat(parsed.validation().publishable()).isTrue();
    assertThat(parsed.definition()).isNotNull();
    assertThat(parsed.definition().agent("seguridad").orElseThrow().outputFields())
        .containsKeys("findings", "nested", "ok");
    assertThat(messages(parsed, Severity.WARNING)).containsExactly(ARRAYS_MESSAGE, ARRAYS_MESSAGE);
    assertThat(errors(parsed)).isEmpty();
  }

  @Test
  void theKeyCannotChangeAndTheVersionIsSkynets() {
    Parsed parsed = DefinitionParser.parse(ADHOC, new Expectations("otro", 3));
    assertThat(messages(parsed, Severity.ERROR))
        .containsExactly("El id de un workflow no se puede cambiar: este es `otro`");
    assertThat(messages(parsed, Severity.WARNING))
        .containsExactly("La versión la pone Skynet: esta se guardará como la 3, no la 1");
    assertThat(parsed.key()).isEqualTo("otro");
  }

  @Test
  void withVersionRewritesOnlyTheVersion() {
    String next = DefinitionParser.withVersion(ADHOC, 2);
    assertThat(next).isEqualTo(ADHOC.replace("version: 1", "version: 2"));
    String noVersion = "id: a1\nstages:\n  - id: a\n    type: agent\n    prompt: x\n";
    assertThat(DefinitionParser.withVersion(noVersion, 2)).isEqualTo(noVersion);
  }

  @Test
  void unknownTypesAndWrongShapesAreErrors() {
    Parsed parsed =
        parse(
            """
            id: formas
            stages:
              - id: a
                type: agnet
                prompt: x
                dependsOn: a
              - nada
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .containsExactly(
            "Tipo de fase `agnet` desconocido; ¿quisiste decir `agent`?. Admite: agent, command,"
                + " parallel, conditional, verification, human-approval, github-pr, github-check,"
                + " github-merge, merge, deploy",
            "`dependsOn` debe ser una lista, p. ej. `dependsOn: [plan]`",
            "`stages[1]` debe ser un objeto con claves (`clave: valor`)");
  }

  @Test
  void theExampleInTheDocsIsPublishable() throws java.io.IOException {
    String docs = java.nio.file.Files.readString(java.nio.file.Path.of("../docs/workflows.md"));
    int start = docs.indexOf("```yaml\n") + "```yaml\n".length();
    String yaml = docs.substring(start, docs.indexOf("```", start));
    Parsed parsed = parse(yaml);
    assertThat(parsed.validation().problems()).isEmpty();
    assertThat(parsed.definition().inputs().getFirst().defaultValue()).isEqualTo("seguridad");
  }

  @Test
  void retryRepeatsAgentAndCommandStagesAndEachParallelChild() {
    Parsed parsed =
        parse(
            """
            id: reintentos
            agents:
              calidad:
                prompt: Revisa
              seguridad:
                prompt: Revisa la seguridad
            stages:
              - id: implement
                type: agent
                prompt: Implementa
                retry:
                  maxAttempts: 3
              - id: tests
                type: command
                command: make test
                dependsOn: [implement]
                retry: {maxAttempts: 2, on: [timeout, error], delay: 2m}
              - id: review
                type: parallel
                dependsOn: [tests]
                children:
                  - agent: calidad
                    retry: {maxAttempts: 2, delay: 1h}
                  - agent: seguridad
            """);
    assertThat(parsed.validation().problems()).isEmpty();
    assertThat(parsed.validation().publishable()).isTrue();
    WorkflowDefinition definition = parsed.definition();
    assertThat(definition.stage("implement").orElseThrow().retry())
        .isEqualTo(new Retry(3, Retry.DEFAULT_ON, Duration.ofSeconds(30)));
    assertThat(definition.stage("tests").orElseThrow().retry())
        .isEqualTo(
            new Retry(2, List.of(AgentFailure.TIMEOUT, AgentFailure.ERROR), Duration.ofMinutes(2)));
    StageDefinition review = definition.stage("review").orElseThrow();
    assertThat(review.retry()).isNull();
    assertThat(review.child("calidad").orElseThrow().retry().delay())
        .isEqualTo(Duration.ofHours(1));
    assertThat(review.child("seguridad").orElseThrow().retry()).isNull();

    // La espera se dobla en cada intento, hasta una hora.
    Retry retry = definition.stage("implement").orElseThrow().retry();
    assertThat(retry.delayAfter(1)).isEqualTo(Duration.ofSeconds(30));
    assertThat(retry.delayAfter(2)).isEqualTo(Duration.ofSeconds(60));
    assertThat(new Retry(5, Retry.DEFAULT_ON, Duration.ofMinutes(40)).delayAfter(3))
        .isEqualTo(Duration.ofHours(1));
    assertThat(retry.retries(AgentFailure.LOST, 2)).isTrue();
    assertThat(retry.retries(AgentFailure.LOST, 3)).isFalse();
    assertThat(retry.retries(AgentFailure.TIMEOUT, 1)).isFalse();
    assertThat(retry.retries(null, 1)).isFalse();
  }

  @Test
  void timeoutLimitsEachAttemptOfAStageAndNotAConditionalOne() {
    Parsed parsed =
        parse(
            """
            id: limites
            stages:
              - id: implement
                type: agent
                prompt: Implementa
                timeout: 45m
              - id: aprobar
                type: human-approval
                dependsOn: [implement]
                action: Aprobar
                timeout: 72h
              - id: tests
                type: command
                command: make test
                dependsOn: [aprobar]
                timeout: 30s
            """);
    assertThat(parsed.validation().problems()).isEmpty();
    assertThat(parsed.validation().publishable()).isTrue();
    WorkflowDefinition definition = parsed.definition();
    assertThat(definition.stage("implement").orElseThrow().timeout())
        .isEqualTo(Duration.ofMinutes(45));
    assertThat(definition.stage("aprobar").orElseThrow().timeoutSeconds()).isEqualTo(259_200);
    assertThat(definition.stage("tests").orElseThrow().timeout()).isEqualTo(Duration.ofSeconds(30));

    Parsed wrong =
        parse(
            """
            id: limites
            stages:
              - id: implement
                type: agent
                prompt: Implementa
                timeout: 200h
              - id: decide
                type: conditional
                dependsOn: [implement]
                condition: implement.status == "SUCCEEDED"
                timeout: 1m
              - id: tests
                type: command
                command: make test
                dependsOn: [implement]
                timeout: media hora
            """);
    assertThat(messages(wrong, Severity.ERROR))
        .containsExactlyInAnyOrder(
            "`stages.implement.timeout` no puede pasar de 168 h",
            "`timeout` no vale en una fase `conditional`: solo evalúa su condición",
            "`media hora` no es una duración: usa segundos, minutos u horas, p. ej. `30s`, `2m`");
  }

  @Test
  void phaseNamesTheMacroPhaseOfAStageForTheGraphLanes() {
    Parsed parsed =
        parse(
            """
            id: carriles
            stages:
              - id: spec
                type: agent
                prompt: Especifica
                phase: spec
              - id: implement
                type: agent
                prompt: Implementa
                dependsOn: [spec]
                phase: implement
              - id: tests
                type: command
                command: make test
                dependsOn: [implement]
            """);
    assertThat(parsed.validation().problems()).isEmpty();
    WorkflowDefinition definition = parsed.definition();
    assertThat(definition.stage("spec").orElseThrow().phase()).isEqualTo("spec");
    assertThat(definition.stage("implement").orElseThrow().phase()).isEqualTo("implement");
    assertThat(definition.stage("tests").orElseThrow().phase()).isNull();

    Parsed wrong =
        parse(
            """
            id: carriles
            stages:
              - id: implement
                type: agent
                prompt: Implementa
                phase: implemnt
            """);
    assertThat(messages(wrong, Severity.ERROR))
        .containsExactly(
            "`phase: implemnt` no se conoce; ¿quisiste decir `implement`?. Admite: spec, plan,"
                + " implement, test, review, deliver");
  }

  @Test
  void memorySaysHowTheAgentOfAStageUsesTheProjectMemory() {
    Parsed parsed =
        parse(
            """
            id: memoria
            agents:
              revisor:
                prompt: Revisa
            stages:
              - id: investigar
                type: agent
                prompt: Investiga
                memory: read
              - id: revisar
                type: parallel
                dependsOn: [investigar]
                memory: off
                children:
                  - id: seguridad
                    agent: revisor
              - id: implementar
                type: agent
                prompt: Implementa
                dependsOn: [revisar]
            """);
    assertThat(parsed.validation().problems()).isEmpty();
    WorkflowDefinition definition = parsed.definition();
    assertThat(definition.stage("investigar").orElseThrow().memory()).isEqualTo("read");
    // `off` es un texto, no el booleano de YAML 1.1.
    assertThat(definition.stage("revisar").orElseThrow().memory()).isEqualTo("off");
    assertThat(definition.stage("implementar").orElseThrow().memory()).isNull();
    assertThat(definition.stage("implementar").orElseThrow().memoryOrDefault()).isEqualTo("write");

    Parsed wrong =
        parse(
            """
            id: memoria
            stages:
              - id: implementar
                type: agent
                prompt: Implementa
                memory: raed
              - id: tests
                type: command
                command: make test
                dependsOn: [implementar]
                memory: read
            """);
    assertThat(messages(wrong, Severity.ERROR))
        .containsExactlyInAnyOrder(
            "`memory: raed` no se conoce; ¿quisiste decir `read`?. Admite: off, read, write,"
                + " curate",
            "`memory` solo vale en fases `agent` y `parallel`: las demás no tienen agente");
  }

  @Test
  void theCuratorIsASingleAgent() {
    WorkflowDefinition definition =
        parse(
                """
                id: curar
                stages:
                  - id: curar
                    type: agent
                    prompt: Cura
                    memory: curate
                """)
            .definition();
    assertThat(definition.stage("curar").orElseThrow().memory()).isEqualTo("curate");
    Parsed wrong =
        parse(
            """
            id: curar
            agents:
              uno:
                prompt: Cura
            stages:
              - id: curar
                type: parallel
                memory: curate
                children:
                  - agent: uno
            """);
    assertThat(messages(wrong, Severity.ERROR))
        .contains("`memory: curate` solo vale en fases `agent`: el curador es un único agente");
  }

  @Test
  void retryOnlyFitsStagesThatDoWorkAndSaysWhatIsWrong() {
    Parsed parsed =
        parse(
            """
            id: reintentos-mal
            agents:
              calidad:
                prompt: Revisa
            stages:
              - id: implement
                type: agent
                prompt: Implementa
                retry: {on: [error]}
              - id: tests
                type: command
                command: make test
                dependsOn: [implement]
                retry: {maxAttempts: 9, on: [errror], delay: 5 minutos}
              - id: review
                type: parallel
                dependsOn: [tests]
                retry: {maxAttempts: 2}
                children:
                  - agent: calidad
                    retry: {maxAttempts: 2, delay: 2h}
              - id: aprobar
                type: human-approval
                dependsOn: [review]
                action: Aprobar
                retry: {maxAttempts: 2}
            """);
    assertThat(messages(parsed, Severity.ERROR))
        .containsExactlyInAnyOrder(
            "A `retry` le falta `maxAttempts`, los intentos en total, p. ej. `maxAttempts: 3`",
            "`stages.tests.retry.maxAttempts` debe estar entre 1 y 5",
            "Fallo `errror` desconocido; ¿quisiste decir `error`?. Admite: lost, start, error,"
                + " timeout, budget, verification, quota",
            "`5 minutos` no es una duración: usa segundos, minutos u horas, p. ej. `30s`, `2m`",
            "En una fase `parallel`, pon `retry` en cada hijo de `children`: se reintenta solo el"
                + " hijo que falla",
            "`stages.review.children[0].retry.delay` no puede pasar de 1 h",
            "`retry` solo vale en fases `agent` y `command`; esta es `human-approval`");
  }

  @Test
  void onQuotaSaysWhetherAnAgentWaitsForItsQuota() {
    Parsed parsed =
        parse(
            """
            id: cuota
            agents:
              paciente:
                prompt: hola
              prisa:
                prompt: hola
                onQuota: fail
              explicito:
                prompt: hola
                onQuota: wait
            stages:
              - id: a
                type: agent
                agent: paciente
              - id: b
                type: agent
                agent: prisa
              - id: c
                type: agent
                agent: explicito
            """);

    assertThat(errors(parsed)).isEmpty();
    WorkflowDefinition definition = parsed.definition();
    assertThat(definition.agent("paciente").orElseThrow().waitsForQuota()).isTrue();
    assertThat(definition.agent("prisa").orElseThrow().waitsForQuota()).isFalse();
    assertThat(definition.agent("explicito").orElseThrow().waitsForQuota()).isTrue();
  }

  @Test
  void onQuotaOnlyAcceptsWaitFailOrFallbackWithAFallback() {
    Parsed parsed =
        parse(
            """
            id: cuota
            agents:
              reserva:
                prompt: hola
                onQuota: fallback
              raro:
                prompt: hola
                onQuota: luego
            stages:
              - id: a
                type: agent
                agent: reserva
              - id: b
                type: agent
                agent: raro
            """);

    assertThat(messages(parsed, Severity.ERROR))
        .containsExactlyInAnyOrder(
            "`onQuota: fallback` necesita un proveedor de reserva: añade `fallback: {provider:"
                + " codex, model: …}` al agente",
            "`onQuota` vale `wait` (esperar a que se renueve la cuota), `fail` (fallar en cuanto"
                + " se acabe) o `fallback` (cambiar al proveedor de reserva); no `luego`");
  }

  @Test
  void aFallbackIsAnotherProviderWithAnOptionalModel() {
    Parsed parsed =
        parse(
            """
            id: cuota
            agents:
              desarrollador:
                model: sonnet
                fallback:
                  provider: codex
                  model: gpt-6.1
              revisor:
                provider: codex
                fallback: {provider: claude-code}
              paciente:
                fallback: {provider: antigravity}
                onQuota: wait
              explicito:
                fallback: {provider: codex}
                onQuota: fallback
            stages:
              - id: a
                type: agent
                agent: desarrollador
                prompt: hola
              - id: b
                type: agent
                agent: revisor
                prompt: hola
              - id: c
                type: agent
                agent: paciente
                prompt: hola
              - id: d
                type: agent
                agent: explicito
                prompt: hola
            """);

    assertThat(errors(parsed)).isEmpty();
    WorkflowDefinition definition = parsed.definition();
    AgentDefinition desarrollador = definition.agent("desarrollador").orElseThrow();
    assertThat(desarrollador.fallback())
        .isEqualTo(new AgentDefinition.Fallback("codex", "gpt-6.1"));
    assertThat(desarrollador.fallsBack()).isTrue();
    assertThat(definition.agent("revisor").orElseThrow().fallback())
        .isEqualTo(new AgentDefinition.Fallback("claude-code", null));
    assertThat(definition.agent("paciente").orElseThrow().fallsBack()).isFalse();
    assertThat(definition.agent("explicito").orElseThrow().fallsBack()).isTrue();
    assertThat(messages(parsed, Severity.WARNING))
        .containsExactly(
            "Con `onQuota: wait` el agente no usa nunca su `fallback`: quítalo o pon `onQuota:"
                + " fallback`");
  }

  @Test
  void aFallbackNeedsAnotherProviderThatRuns() {
    Parsed parsed =
        parse(
            """
            id: cuota
            agents:
              mismo:
                fallback: {provider: claude-code}
              sin-proveedor:
                fallback: {model: gpt-6.1}
              retirado:
                fallback: {provider: gemini}
              raro:
                fallback: {provider: codex, extra: 1}
            stages:
              - id: a
                type: agent
                agent: mismo
                prompt: hola
            """);

    assertThat(messages(parsed, Severity.ERROR))
        .anySatisfy(m -> assertThat(m).startsWith("La reserva tiene que ser otro proveedor"))
        .anySatisfy(m -> assertThat(m).startsWith("`fallback` necesita `provider`"))
        .anySatisfy(m -> assertThat(m).startsWith("Gemini CLI se ha retirado"))
        .anySatisfy(m -> assertThat(m).contains("extra"));
  }

  private static Parsed parse(String yaml) {
    return DefinitionParser.parse(yaml, Expectations.NONE);
  }

  private static List<Problem> errors(Parsed parsed) {
    return parsed.validation().problems().stream()
        .filter(p -> p.severity() == Severity.ERROR)
        .toList();
  }

  private static List<String> messages(Parsed parsed, Severity severity) {
    return parsed.validation().problems().stream()
        .filter(p -> p.severity() == severity)
        .map(Problem::message)
        .toList();
  }
}
