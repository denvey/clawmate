import { useEffect, useId, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import * as Select from "@radix-ui/react-select";
import {
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Minus,
  Plus,
} from "lucide-react";
import { DayFlag, DayPicker, SelectionState, UI } from "react-day-picker";
import { zhCN } from "react-day-picker/locale";

const EMPTY_SELECT_VALUE = "__xinmo_empty_value__";

export interface SelectFieldOption {
  value: string;
  label: string;
  displayLabel?: string;
}

export interface SelectFieldGroup {
  label?: string;
  options: SelectFieldOption[];
}

export function SelectControl({
  value,
  groups,
  onValueChange,
  disabled = false,
  ariaLabel,
  labelledBy,
  className,
}: {
  value: string;
  groups: SelectFieldGroup[];
  onValueChange: (value: string) => void;
  disabled?: boolean;
  ariaLabel?: string;
  labelledBy?: string;
  className?: string;
}) {
  const visibleGroups = groups.filter((group) => group.options.length > 0);
  const options = visibleGroups.flatMap((group) => group.options);
  const fallbackOption = options.find((option) => option.value === "");
  const selectedOption = options.find((option) => option.value === value) ?? fallbackOption;
  const normalizedValue = options.some((option) => option.value === value) ? value : "";

  return (
    <Select.Root
      value={normalizedValue || EMPTY_SELECT_VALUE}
      disabled={disabled}
      onValueChange={(nextValue) => onValueChange(nextValue === EMPTY_SELECT_VALUE ? "" : nextValue)}
    >
      <Select.Trigger
        className={`form-control-trigger app-select__trigger ${className ?? ""}`.trim()}
        aria-label={ariaLabel}
        aria-labelledby={labelledBy}
        title={selectedOption?.displayLabel ?? selectedOption?.label}
      >
        <Select.Value>{selectedOption?.displayLabel ?? selectedOption?.label}</Select.Value>
        <Select.Icon className="form-control-trigger__chevron">
          <ChevronDown size={15} aria-hidden="true" />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          className="app-select__content"
          position="popper"
          sideOffset={6}
          collisionPadding={12}
          onEscapeKeyDown={(event) => event.stopPropagation()}
        >
          <Select.ScrollUpButton className="app-select__scroll-button">
            <ChevronUp size={14} aria-hidden="true" />
          </Select.ScrollUpButton>
          <Select.Viewport className="app-select__viewport">
            {visibleGroups.map((group, groupIndex) => (
              <Select.Group key={`${group.label ?? "default"}-${groupIndex}`} className="app-select__group">
                {group.label && <Select.Label className="app-select__label" title={group.label}>{group.label}</Select.Label>}
                {group.options.map((option) => (
                  <Select.Item
                    key={option.value || EMPTY_SELECT_VALUE}
                    value={option.value || EMPTY_SELECT_VALUE}
                    className="app-select__item"
                    title={option.label}
                  >
                    <Select.ItemText>{option.label}</Select.ItemText>
                    <Select.ItemIndicator className="app-select__indicator">
                      <Check size={14} aria-hidden="true" />
                    </Select.ItemIndicator>
                  </Select.Item>
                ))}
              </Select.Group>
            ))}
          </Select.Viewport>
          <Select.ScrollDownButton className="app-select__scroll-button">
            <ChevronDown size={14} aria-hidden="true" />
          </Select.ScrollDownButton>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}

export function SelectField({
  label,
  value,
  groups,
  onValueChange,
  disabled = false,
}: {
  label: string;
  value: string;
  groups: SelectFieldGroup[];
  onValueChange: (value: string) => void;
  disabled?: boolean;
}) {
  const labelId = useId();

  return (
    <div className="editor-field">
      <span id={labelId}>{label}</span>
      <SelectControl
        value={value}
        groups={groups}
        onValueChange={onValueChange}
        disabled={disabled}
        labelledBy={labelId}
      />
    </div>
  );
}

export function DatePickerField({
  label,
  value,
  onValueChange,
  disabled = false,
}: {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  disabled?: boolean;
}) {
  const labelId = useId();
  const selectedDate = dateValueToDate(value);
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(selectedDate ?? new Date());

  useEffect(() => {
    const nextSelectedDate = dateValueToDate(value);
    if (nextSelectedDate) setMonth(nextSelectedDate);
  }, [value]);

  const selectDate = (date: Date) => {
    onValueChange(dateToDateValue(date));
    setMonth(date);
    setOpen(false);
  };

  return (
    <div className="editor-field">
      <span id={labelId}>{label}</span>
      <Popover.Root
        open={open}
        onOpenChange={(nextOpen) => {
          if (nextOpen) setMonth(dateValueToDate(value) ?? new Date());
          setOpen(nextOpen);
        }}
      >
        <Popover.Trigger asChild>
          <button
            type="button"
            className={`form-control-trigger date-picker__trigger ${selectedDate ? "" : "is-empty"}`}
            aria-labelledby={labelId}
            disabled={disabled}
          >
            <CalendarDays className="date-picker__icon" size={15} aria-hidden="true" />
            <span>{selectedDate ? formatDisplayDate(selectedDate) : "选择日期"}</span>
            <ChevronDown className="form-control-trigger__chevron" size={15} aria-hidden="true" />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            className="date-picker__content"
            align="start"
            sideOffset={6}
            collisionPadding={12}
            onEscapeKeyDown={(event) => event.stopPropagation()}
          >
            <DayPicker
              mode="single"
              locale={zhCN}
              month={month}
              onMonthChange={setMonth}
              selected={selectedDate}
              onSelect={(date) => {
                if (date) selectDate(date);
              }}
              showOutsideDays
              fixedWeeks
              classNames={{
                [UI.Root]: "date-calendar",
                [UI.Chevron]: "date-calendar__chevron",
                [UI.Months]: "date-calendar__months",
                [UI.Month]: "date-calendar__month",
                [UI.MonthCaption]: "date-calendar__caption",
                [UI.CaptionLabel]: "date-calendar__caption-label",
                [UI.Nav]: "date-calendar__nav",
                [UI.PreviousMonthButton]: "date-calendar__nav-button date-calendar__nav-button--previous",
                [UI.NextMonthButton]: "date-calendar__nav-button date-calendar__nav-button--next",
                [UI.MonthGrid]: "date-calendar__grid",
                [UI.Weekdays]: "date-calendar__weekdays",
                [UI.Weekday]: "date-calendar__weekday",
                [UI.Weeks]: "date-calendar__weeks",
                [UI.Week]: "date-calendar__week",
                [UI.Day]: "date-calendar__day",
                [UI.DayButton]: "date-calendar__day-button",
                [DayFlag.outside]: "is-outside",
                [DayFlag.today]: "is-today",
                [DayFlag.disabled]: "is-disabled",
                [DayFlag.hidden]: "is-hidden",
                [DayFlag.focused]: "is-focused",
                [SelectionState.selected]: "is-selected",
              }}
              components={{
                Chevron: ({ orientation, className }) => {
                  const Icon = orientation === "left" ? ChevronLeft : orientation === "right" ? ChevronRight : orientation === "up" ? ChevronUp : ChevronDown;
                  return <Icon className={className} size={15} aria-hidden="true" />;
                },
              }}
            />
            <div className="date-picker__actions">
              <button
                type="button"
                className="date-picker__action"
                disabled={!value}
                onClick={() => {
                  onValueChange("");
                  setOpen(false);
                }}
              >
                清除
              </button>
              <button type="button" className="date-picker__action is-primary" onClick={() => selectDate(new Date())}>
                今天
              </button>
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}

export function NumberStepperField({
  label,
  value,
  onValueChange,
  min,
  max,
  step = 1,
  placeholder,
  disabled = false,
}: {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  min: number;
  max: number;
  step?: number;
  placeholder?: string;
  disabled?: boolean;
}) {
  const inputId = useId();
  const numericValue = value ? Number(value) : undefined;
  const changeBy = (direction: -1 | 1) => {
    const base = numericValue ?? min;
    const nextValue = numericValue === undefined ? min : Math.min(max, Math.max(min, base + direction * step));
    onValueChange(String(nextValue));
  };

  return (
    <div className="editor-field">
      <label htmlFor={inputId}>{label}</label>
      <div className="number-stepper">
        <button
          type="button"
          className="number-stepper__button"
          aria-label={`减少${label}`}
          disabled={disabled || (numericValue !== undefined && numericValue <= min)}
          onClick={() => changeBy(-1)}
        >
          <Minus size={14} aria-hidden="true" />
        </button>
        <input
          id={inputId}
          type="number"
          min={min}
          max={max}
          step={step}
          inputMode="numeric"
          value={value}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(event) => {
            const nextValue = event.target.value;
            if (!nextValue) {
              onValueChange("");
              return;
            }
            onValueChange(String(Math.min(max, Math.max(min, Number(nextValue)))));
          }}
        />
        <button
          type="button"
          className="number-stepper__button"
          aria-label={`增加${label}`}
          disabled={disabled || (numericValue !== undefined && numericValue >= max)}
          onClick={() => changeBy(1)}
        >
          <Plus size={14} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

function dateValueToDate(value: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return undefined;
  return date;
}

function dateToDateValue(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDisplayDate(date: Date): string {
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}
