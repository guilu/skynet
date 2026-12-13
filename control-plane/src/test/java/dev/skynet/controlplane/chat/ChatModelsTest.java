package dev.skynet.controlplane.chat;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.skynet.controlplane.shared.InvalidRequestException;
import org.junit.jupiter.api.Test;

class ChatModelsTest {

  @Test
  void codexOffersItsConfigDefaultAndTheConfiguredModels() {
    ChatModels models = new ChatModels(null, null, " gpt-a, ,gpt-b,default,gpt-a ", "gemini-x");

    assertThat(models.choose("codex", null)).isEqualTo(new ChatModels.Choice("codex", "default"));
    assertThat(models.choose("codex", "gpt-b")).isEqualTo(new ChatModels.Choice("codex", "gpt-b"));
    assertThatThrownBy(() -> models.choose("codex", "haiku"))
        .isInstanceOf(InvalidRequestException.class)
        .hasMessage("«haiku» no es un modelo del chat con Codex: default, gpt-a, gpt-b");
    assertThat(models.choose("antigravity", null))
        .isEqualTo(new ChatModels.Choice("antigravity", "default"));
    assertThat(models.choose("antigravity", "gemini-x"))
        .isEqualTo(new ChatModels.Choice("antigravity", "gemini-x"));
    assertThatThrownBy(() -> models.choose("gemini", null))
        .isInstanceOf(InvalidRequestException.class)
        .hasMessage("El chat no sabe contestar con el proveedor «gemini»");
    assertThat(models.choose(null, null)).isEqualTo(new ChatModels.Choice("claude-code", "haiku"));
  }
}
