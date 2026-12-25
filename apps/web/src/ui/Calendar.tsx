import { DayPicker, type DayPickerProps } from "react-day-picker";

const focus = "focus-ring";

export type CalendarProps = DayPickerProps;

// Unstyled react-day-picker wrapper dressed in Ink's Paper, Night, and Saffron tokens.
// Zero default stylesheet is imported so every color, ring, and size matches the app.
export function Calendar({ classNames, ...props }: CalendarProps) {
  return (
    <DayPicker
      navLayout="around"
      showOutsideDays={false}
      classNames={{
        root: "text-ink select-none",
        months: "flex flex-col gap-3",
        month: "relative flex flex-col gap-2.5",
        month_caption: "flex h-8 items-center justify-center px-8",
        caption_label: "text-[13.5px] font-medium text-ink",
        nav: "flex items-center",
        button_previous: `absolute top-0 left-0 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-ink-muted transition-colors duration-150 hover:bg-row-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-ink-muted aria-disabled:cursor-not-allowed aria-disabled:opacity-30 aria-disabled:hover:bg-transparent aria-disabled:hover:text-ink-muted motion-reduce:transition-none ${focus}`,
        button_next: `absolute top-0 right-0 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-ink-muted transition-colors duration-150 hover:bg-row-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-ink-muted aria-disabled:cursor-not-allowed aria-disabled:opacity-30 aria-disabled:hover:bg-transparent aria-disabled:hover:text-ink-muted motion-reduce:transition-none ${focus}`,
        chevron: "h-4 w-4 fill-current",
        month_grid: "border-collapse",
        weekdays: "flex",
        weekday: "flex h-8 w-9 items-center justify-center text-[11.5px] font-medium text-ink-muted",
        weeks: "flex flex-col gap-0.5",
        week: "flex",
        day: "relative flex h-9 w-9 items-center justify-center p-0",
        day_button: `relative flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-[13px] text-ink tabular-nums transition-colors duration-150 hover:bg-row-hover disabled:cursor-default disabled:text-ink-muted disabled:opacity-30 disabled:hover:bg-transparent motion-reduce:transition-none ${focus}`,
        selected: "[&>button]:bg-accent [&>button]:font-medium [&>button]:text-on-ink [&>button]:hover:bg-accent [&>button]:opacity-100 [&>button]:after:bg-on-ink",
        today: "[&>button]:font-medium",
        disabled: "pointer-events-none",
        hidden: "invisible",
        ...classNames
      }}
      {...props}
    />
  );
}
