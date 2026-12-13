package dev.skynet.controlplane.chat;

import dev.skynet.controlplane.runner.RunnerDirectory;
import dev.skynet.controlplane.shared.InvalidRequestException;
import dev.skynet.controlplane.workflow.ChatAgents;
import dev.skynet.controlplane.workflow.QuotaWaits;
import dev.skynet.protocol.AgentProviderKind;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Con qué proveedor y modelo puede contestar Skyny (CV-C, docs/chat.md): el catálogo que enseña la
 * cortina, con lo que hay ahora mismo (runner del chat en línea, cuota en pausa), y la validación
 * de lo que se elige para una conversación.
 *
 * <p>Los proveedores van con la suscripción de la cuenta del runner: no hay límite en dólares, lo
 * que manda son las ventanas de 5 h y semanales de cada CLI. Codex contesta desde CV-E y
 * Antigravity desde CV-F.
 */
@Component
public class ChatModels {

  /** El proveedor por defecto del chat. */
  public static final String DEFAULT_PROVIDER = AgentProviderKind.CLAUDE_CODE.id();

  /** El modelo por defecto del chat: rápido y barato. */
  public static final String DEFAULT_MODEL = "haiku";

  /** Un modelo que se puede elegir. */
  public record Model(String id, String name) {}

  /** Una ventana de cuota agotada: cuál ({@code five_hour}, {@code seven_day}…) y hasta cuándo. */
  public record Pause(String window, Instant resetsAt) {}

  /**
   * Un proveedor del chat.
   *
   * @param available si hay un runner del chat en línea que lo tenga
   * @param pause si su cuota está agotada, cuál y hasta cuándo; {@code null} si tiene o no se sabe
   */
  public record Provider(
      String id,
      String name,
      boolean available,
      Pause pause,
      String defaultModel,
      List<Model> models) {}

  /** Los proveedores que el chat sabe usar y sus modelos, sin el estado de ahora. */
  private record Known(AgentProviderKind kind, String defaultModel, List<Model> models) {}

  /** El modelo «Por defecto» de un CLI ({@link ChatAgents#CLI_DEFAULT}). */
  public static final String CLI_DEFAULT = ChatAgents.CLI_DEFAULT;

  /** Claude Code: alias que su CLI resuelve al último modelo de cada familia. */
  private static final Known CLAUDE =
      new Known(
          AgentProviderKind.CLAUDE_CODE,
          DEFAULT_MODEL,
          List.of(
              new Model("haiku", "Haiku"),
              new Model("sonnet", "Sonnet"),
              new Model("opus", "Opus")));

  private final RunnerDirectory runners;
  private final QuotaWaits quota;
  private final List<Known> providers;

  /**
   * @param codexModels los modelos de Codex que se ofrecen además de «Por defecto», separados por
   *     comas ({@code skynet.chat.codex-models}): sus nombres cambian a menudo y dependen del plan,
   *     así que no van en el código. Se comprueban con {@code /model} en {@code codex}.
   * @param agyModels lo mismo para Antigravity (CV-F, {@code skynet.chat.antigravity-models}): los
   *     ids que da {@code agy models}.
   */
  ChatModels(
      RunnerDirectory runners,
      QuotaWaits quota,
      @Value("${skynet.chat.codex-models:}") String codexModels,
      @Value("${skynet.chat.antigravity-models:}") String agyModels) {
    this.runners = runners;
    this.quota = quota;
    this.providers =
        List.of(
            CLAUDE,
            new Known(AgentProviderKind.CODEX, CLI_DEFAULT, configured(codexModels)),
            new Known(AgentProviderKind.ANTIGRAVITY, CLI_DEFAULT, configured(agyModels)));
  }

  /** «Por defecto» y los modelos de la configuración, separados por comas, sin repetir. */
  private static List<Model> configured(String models) {
    List<Model> list = new ArrayList<>(List.of(new Model(CLI_DEFAULT, "Por defecto")));
    Arrays.stream(models == null ? new String[0] : models.split(","))
        .map(String::strip)
        .filter(m -> !m.isEmpty() && !m.equals(CLI_DEFAULT))
        .distinct()
        .forEach(m -> list.add(new Model(m, m)));
    return List.copyOf(list);
  }

  /** El catálogo, con lo que hay ahora mismo. */
  public List<Provider> catalog() {
    return providers.stream()
        .map(
            k ->
                new Provider(
                    k.kind().id(),
                    k.kind().displayName(),
                    runners.chatAvailable(k.kind().id()),
                    pause(k.kind().id(), null).orElse(null),
                    k.defaultModel(),
                    k.models()))
        .toList();
  }

  /**
   * El proveedor y el modelo que se piden, con sus valores por defecto: sin proveedor, el del chat;
   * sin modelo, el del proveedor.
   *
   * @throws InvalidRequestException si el proveedor o el modelo no están en el catálogo
   */
  public Choice choose(String provider, String model) {
    String p = provider == null || provider.isBlank() ? DEFAULT_PROVIDER : provider.strip();
    Known known =
        providers.stream()
            .filter(k -> k.kind().id().equals(p))
            .findFirst()
            .orElseThrow(
                () ->
                    new InvalidRequestException(
                        "El chat no sabe contestar con el proveedor «" + p + "»"));
    String m = model == null || model.isBlank() ? known.defaultModel() : model.strip();
    if (known.models().stream().noneMatch(x -> x.id().equals(m))) {
      throw new InvalidRequestException(
          "«"
              + m
              + "» no es un modelo del chat con "
              + known.kind().displayName()
              + ": "
              + String.join(", ", known.models().stream().map(Model::id).toList()));
    }
    return new Choice(p, m);
  }

  /** Un proveedor y un modelo del catálogo. */
  public record Choice(String provider, String model) {}

  /**
   * Si la cuota de {@code provider} está agotada en todos sus runners: cuál y hasta cuándo. Vacío
   * si alguno tiene cuota, si no se sabe o si «Continuar tras la cuota» (CQ-A) está apagado.
   */
  public Optional<Pause> pause(String provider, String model) {
    return quota.blocked(provider, model, null).map(b -> new Pause(b.window(), b.resetsAt()));
  }
}
