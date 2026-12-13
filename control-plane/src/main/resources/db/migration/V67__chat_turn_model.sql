-- CV-C: cada conversación elige proveedor y modelo, y pueden cambiar entre mensajes. El turno
-- guarda el modelo que se le pidió (el alias, p. ej. «sonnet») y la respuesta de Skyny, el turno
-- que la escribió: así cada respuesta dice con qué modelo se contestó, aunque luego se cambie.
ALTER TABLE chat_turn ADD COLUMN provider text;
ALTER TABLE chat_turn ADD COLUMN model text;

ALTER TABLE conversation_message
    ADD COLUMN agent_run_id uuid REFERENCES agent_run (id) ON DELETE SET NULL;
