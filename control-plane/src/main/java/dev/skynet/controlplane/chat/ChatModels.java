package dev.skynet.controlplane.chat;

import dev.skynet.controlplane.runner.RunnerDirectory;
import dev.skynet.controlplane.shared.InvalidRequestException;
import dev.skynet.controlplane.workflow.QuotaWaits;
import dev.skynet.protocol.AgentProviderKind;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.springframework.stereotype.Component;

/**
 * Con qué proveedor y modelo puede contestar Skyny (CV-C, docs/chat.md): el catálogo que enseña la
 * cortina, con lo que hay ahora mismo (runner del chat en línea, cuota en pausa), y la validación
 * de lo que se elige para una conversación.
 *
 * <p>Los proveedores van con la suscripción de la cuenta del runner: no hay límite en dólares, lo
 * que manda son las ventanas de 5 h y semanales de cada CLI. Codex (CV-E) y Antigravity (CV-F) se
 * añaden aquí cuando el runner sepa contestar con ellos.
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

  /** Alias que el CLI de Claude Code resuelve al último modelo de cada familia. */
  private static final List<Known> KNOWN =
      List.of(
          new Known(
              AgentProviderKind.CLAUDE_CODE,
              DEFAULT_MODEL,
              List.of(
                  new Model("haiku", "Haiku"),
                  new Model("sonnet", "Sonnet"),
                  new Model("opus", "Opus"))));

  private final RunnerDirectory runners;
  private final QuotaWaits quota;

  ChatModels(RunnerDirectory runners, QuotaWaits quota) {
    this.runners = runners;
    this.quota = quota;
  }

  /** El catálogo, con lo que hay ahora mismo. */
  public List<Provider> catalog() {
    boolean online = runners.chatAvailable();
    return KNOWN.stream()
        .map(
            k ->
                new Provider(
                    k.kind().id(),
                    k.kind().displayName(),
                    online,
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
        KNOWN.stream()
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
