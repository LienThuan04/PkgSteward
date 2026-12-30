"use client"

import { useTranslations } from "next-intl"

import { UnitNumberInput } from "@/components/features/settings/unit-number-input"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  type PluginValidationCode,
  resolvePluginFieldUnit,
} from "@/lib/settings/validation/settings-validation"
import type { DiscoveredPlugin } from "@/lib/settings/types"

const HEX_SWATCH_REGEX = /^#[0-9a-fA-F]{6}$/

export function PluginConfigFields({
  plugin,
  draft,
  errors,
  onChangeField,
}: {
  plugin: DiscoveredPlugin
  draft: Record<string, string | boolean>
  errors: Record<string, PluginValidationCode>
  onChangeField: (key: string, value: string | boolean) => void
}) {
  const tVal = useTranslations("settings.validation")

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {plugin.settingsSchema.map((field) => {
        const fieldId = `plg-${plugin.id}-${field.key}`
        const currentVal = draft[field.key]
        const fieldError = errors[field.key]

        if (field.type === "boolean") {
          return (
            <div key={field.key} className="flex flex-col gap-1 sm:col-span-2">
              <label className="flex cursor-pointer items-center gap-2.5 text-body-sm select-none">
                <Checkbox
                  checked={currentVal === true}
                  onCheckedChange={(checked) => onChangeField(field.key, checked === true)}
                />
                <span className="font-medium text-foreground">{field.label}</span>
              </label>
              {field.description && (
                <p className="pl-6 text-caption text-muted-foreground">{field.description}</p>
              )}
            </div>
          )
        }

        const selectOptions = (field.options ?? []).filter(
          (opt) => opt.value !== null && opt.value !== undefined && String(opt.value) !== ""
        )
        if (selectOptions.length > 0) {
          const selectVal =
            typeof currentVal === "string"
              ? currentVal
              : typeof currentVal === "boolean"
                ? String(currentVal)
                : ""
          return (
            <div key={field.key} className="flex flex-col gap-1">
              <Label htmlFor={fieldId}>{field.label}</Label>
              <Select
                value={selectVal}
                onValueChange={(nextVal) => onChangeField(field.key, nextVal)}
              >
                <SelectTrigger
                  id={fieldId}
                  aria-invalid={fieldError ? true : undefined}
                  className="h-9 w-full min-w-0 text-body-sm"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {selectOptions.map((opt) => {
                    const optValue = String(opt.value)
                    return (
                      <SelectItem key={optValue} value={optValue}>
                        {opt.label}
                      </SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>
              {field.description && (
                <p className="text-caption text-muted-foreground">{field.description}</p>
              )}
              {fieldError && (
                <p role="alert" className="text-caption text-destructive">
                  {tVal(fieldError)}
                </p>
              )}
            </div>
          )
        }

        if (field.type === "number") {
          const resolvedUnit = resolvePluginFieldUnit(field)
          return (
            <div key={field.key} className="flex flex-col gap-1">
              <Label htmlFor={fieldId}>{field.label}</Label>
              <UnitNumberInput
                id={fieldId}
                type="number"
                compact
                min={field.min}
                max={field.max}
                step={field.integer ? 1 : "any"}
                unit={resolvedUnit}
                value={typeof currentVal === "string" ? currentVal : ""}
                onChange={(e) => onChangeField(field.key, e.target.value)}
                hint={field.description ?? null}
                error={fieldError ? tVal(fieldError) : null}
              />
            </div>
          )
        }

        const stringVal = typeof currentVal === "string" ? currentVal : ""
        const showHexSwatch =
          field.format === "hex-color" && HEX_SWATCH_REGEX.test(stringVal.trim())

        return (
          <div key={field.key} className="flex flex-col gap-1">
            <Label htmlFor={fieldId}>{field.label}</Label>
            <div className="flex items-center gap-2">
              <Input
                id={fieldId}
                type={field.format === "https-url" ? "url" : "text"}
                value={stringVal}
                onChange={(e) => onChangeField(field.key, e.target.value)}
                aria-invalid={fieldError ? true : undefined}
                className="h-9 flex-1 font-mono text-body-sm"
              />
              {showHexSwatch && (
                <span
                  aria-hidden
                  className="size-6 shrink-0 rounded-sm border border-border"
                  style={{ backgroundColor: stringVal.trim() }}
                />
              )}
            </div>
            {field.description && (
              <p className="text-caption text-muted-foreground">{field.description}</p>
            )}
            {fieldError && (
              <p role="alert" className="text-caption text-destructive">
                {tVal(fieldError)}
              </p>
            )}
          </div>
        )
      })}
    </div>
  )
}
