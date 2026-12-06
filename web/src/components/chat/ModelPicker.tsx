import * as Menu from '@radix-ui/react-dropdown-menu'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { api, type ChatChoice } from '../../api'
import { Icon } from '../icons/Icon'
import { choiceLabel } from './chatContext'
import { quotaLine, unavailable } from './modelFormat'

/**
 * La píldora «Claude · Haiku ⌄» junto al botón de enviar (CV-D): un menú por proveedor con sus
 * modelos, lo que lleva gastado en cada ventana y, si no se puede usar ahora, por qué. Lo elegido
 * vale desde el siguiente mensaje.
 */
export function ModelPicker({
  value,
  onChange,
  disabled = false,
}: {
  value: ChatChoice
  onChange: (choice: ChatChoice) => void
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  // La hora para «en pausa hasta…»: la de abrir el menú.
  const [now, setNow] = useState(0)
  const catalog = useQuery({ queryKey: ['chat-models'], queryFn: api.chatModels, enabled: open })
  const windows = useQuery({
    queryKey: ['usage-windows', 'chat'],
    queryFn: () => api.usageWindows(),
    enabled: open,
  })
  return (
    <Menu.Root
      open={open}
      onOpenChange={(o) => {
        if (o) setNow(Date.now())
        setOpen(o)
      }}
      modal={false}
    >
      <Menu.Trigger asChild disabled={disabled}>
        <button type="button" className="curtain-model" aria-label="Modelo de Skyny">
          {choiceLabel(value.provider, value.model)}
          <Icon name="chevron-down" size={14} strokeWidth={2.5} />
        </button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content className="menu chat-models" side="top" align="end" sideOffset={8}>
          {catalog.isPending && <p className="menu-note">Cargando…</p>}
          {catalog.isError && <p className="menu-note">No se pudieron cargar los modelos</p>}
          <Menu.RadioGroup
            value={`${value.provider}/${value.model}`}
            onValueChange={(v) => {
              const [provider, model] = v.split('/')
              onChange({ provider, model })
            }}
          >
            {catalog.data?.map((p) => {
              const blocked = unavailable(p, now)
              const quota = quotaLine(windows.data, p.id)
              return (
                <Menu.Group key={p.id} className="chat-models-group">
                  <Menu.Label className="menu-label chat-models-provider">
                    {p.name}
                    <span className="chat-models-note" data-blocked={blocked ? true : undefined}>
                      {blocked ?? quota ?? ''}
                    </span>
                  </Menu.Label>
                  {p.models.map((m) => (
                    <Menu.RadioItem
                      key={m.id}
                      value={`${p.id}/${m.id}`}
                      className="menu-item"
                      disabled={blocked != null}
                    >
                      {m.name}
                      <Menu.ItemIndicator className="menu-check">
                        <Icon name="check" size={16} strokeWidth={3} />
                      </Menu.ItemIndicator>
                    </Menu.RadioItem>
                  ))}
                </Menu.Group>
              )
            })}
          </Menu.RadioGroup>
          <p className="menu-note">Vale desde el siguiente mensaje</p>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}
