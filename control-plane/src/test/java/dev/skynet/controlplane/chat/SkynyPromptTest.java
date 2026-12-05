package dev.skynet.controlplane.chat;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;

class SkynyPromptTest {

  @Test
  void pideRespuestasConEstructuraYLaHoraDeEspaña() {
    String prompt =
        SkynyPrompt.fresh(
            null, List.of(), "¿Qué hay en marcha?", Instant.parse("2026-12-05T13:27:00Z"));

    assertThat(prompt)
        .contains("La primera línea responde a la pregunta en una sola frase")
        .contains("ponlas en una tabla")
        .contains("**falló**")
        .contains("(/work-items/<id>)")
        .contains("Europe/Madrid")
        .contains("Ahora es sábado, 5 de diciembre de 2026, 14:27 en España.")
        .endsWith("La persona te escribe:\n¿Qué hay en marcha?");
  }
}
