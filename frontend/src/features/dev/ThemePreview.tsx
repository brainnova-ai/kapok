// Development-only theme review page. Deliberately not translated (excluded from i18n checks).
import { PlusIcon, TimerIcon } from "lucide-react"
import { toast } from "sonner"

import { BrandLogo } from "@/components/BrandLogo"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { fauliAnimations } from "@/features/mascot/animations"
import { MascotEmptyState } from "@/features/mascot/MascotEmptyState"
import { slothPoseNames } from "@/features/mascot/poses"
import { Sloth } from "@/features/mascot/Sloth"
import { ProjectDot, projectColors } from "@/features/projects/color"
import { StatusSelect, statuses as taskStatuses } from "@/features/tasks/status"
import { formatDate, formatDuration, formatEuro } from "@/lib/format"

const swatches = [
  ["background", "bg-background"],
  ["card", "bg-card"],
  ["primary", "bg-primary"],
  ["primary-hover", "bg-primary-hover"],
  ["cta", "bg-cta"],
  ["secondary / muted", "bg-muted"],
  ["accent", "bg-accent"],
  ["border", "bg-border"],
  ["input", "bg-input"],
  ["destructive", "bg-destructive"],
  ["chart-1", "bg-chart-1"],
  ["chart-2", "bg-chart-2"],
  ["chart-3", "bg-chart-3"],
  ["chart-4", "bg-chart-4"],
  ["chart-5", "bg-chart-5"],
] as const

const statuses = [
  { value: "not_started", label: "Not started" },
  { value: "in_progress", label: "In progress" },
  { value: "paused", label: "Paused" },
  { value: "done", label: "Done" },
  { value: "closed", label: "Closed" },
]

const entries = [
  {
    task: "ACME-42 Onboarding workshop",
    person: "Lea",
    date: "2026-09-24",
    min: 135,
    cents: 29250,
  },
  {
    task: "ACME-43 Data pipeline review",
    person: "Lea",
    date: "2026-09-25",
    min: 45,
    cents: 9750,
  },
  {
    task: "INT-7 Weekly planning",
    person: "Team",
    date: "2026-09-26",
    min: 60,
    cents: 0,
  },
]

function Section({
  title,
  children,
}: {
  title: string
  children: React.ReactNode
}) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-bold">{title}</h2>
      {children}
    </section>
  )
}

export function ThemePreview() {
  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-10 p-6">
      <header className="flex items-center justify-between">
        <div>
          <BrandLogo />
        </div>
        <span className="text-muted-foreground text-xs">
          Dev only · not translated · formats are always de-DE
        </span>
      </header>

      <Section title="Status and project colors">
        <p className="text-muted-foreground text-sm">
          Mode and sidebar style are set in the user menu (Appearance).
        </p>
        <div className="flex flex-wrap gap-2">
          {taskStatuses.map((status) => (
            <StatusSelect key={status} value={status} onChange={() => {}} />
          ))}
        </div>
        <div className="flex flex-wrap gap-4 text-sm">
          {projectColors.map((color) => (
            <span key={color} className="flex items-center gap-2">
              <ProjectDot color={color} />
              {color}
            </span>
          ))}
        </div>
      </Section>

      <Section title="Fauli">
        <p className="text-muted-foreground text-sm">
          Every pose at scale 4, then the sizes from the character sheet.
          Visibility follows the Fauli setting in the user menu (Appearance);
          motion stops under reduced motion.
        </p>
        <div className="flex flex-wrap items-end gap-6">
          {slothPoseNames.map((pose) => (
            <figure key={pose} className="flex flex-col items-center gap-1">
              <Sloth pose={pose} scale={4} />
              <figcaption className="text-muted-foreground text-xs">
                {pose}
              </figcaption>
            </figure>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-6">
          {(
            [
              ["20 · table icon", <Sloth key="20" pose="facevac" scale={2} />],
              ["30 · menu", <Sloth key="30" pose="face" scale={3} />],
              ["60 · toast", <Sloth key="60" pose="happy" scale={3} />],
              [
                "120 · empty state",
                <Sloth key="120" pose="sit" alt="blink" scale={6} />,
              ],
              [
                "swap · vine",
                <Sloth
                  key="swap"
                  pose="vine"
                  alt="vine2"
                  baseAnimation={fauliAnimations.swap.base}
                  altAnimation={fauliAnimations.swap.alt}
                  scale={4}
                />,
              ],
              [
                "flip · hang/snooze",
                <Sloth
                  key="flip"
                  pose="hang"
                  alt="snooze"
                  altAnimation={fauliAnimations.blink5s}
                  scale={4}
                  flip
                />,
              ],
            ] as const
          ).map(([caption, sloth]) => (
            <figure key={caption} className="flex flex-col items-center gap-1">
              {sloth}
              <figcaption className="text-muted-foreground text-xs">
                {caption}
              </figcaption>
            </figure>
          ))}
        </div>
        <MascotEmptyState
          className="border"
          title="No tasks yet"
          description="MascotEmptyState: sloth, title, description, actions."
        >
          <Button variant="outline">Create task</Button>
        </MascotEmptyState>
      </Section>

      <Section title="Typography">
        <h1 className="text-3xl font-bold tracking-tight">
          Big Data. <span className="font-light">Smart gemacht.</span>
        </h1>
        <h3 className="text-xl font-semibold">Heading 3 in Cipher Navy</h3>
        <p className="max-w-prose">
          Body text in System Teal on white. Inter Regular with a semibold
          lead-in: <strong>Authentizität</strong>: echte Momente statt
          künstlicher Stock-Optik.
        </p>
        <p className="text-muted-foreground text-sm">
          Muted text for secondary information.
        </p>
        <p className="font-mono text-sm">
          {formatDuration(135)} · {formatEuro(123450)} ·{" "}
          {formatDate("2026-09-26")}
        </p>
      </Section>

      <Section title="Colors">
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-5">
          {swatches.map(([name, className]) => (
            <div key={name} className="flex flex-col gap-1 text-xs">
              <div className={`h-12 rounded-lg border ${className}`} />
              {name}
            </div>
          ))}
        </div>
      </Section>

      <Section title="Buttons">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="cta">
            <PlusIcon data-icon="inline-start" /> New task
          </Button>
          <Button>Primary</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Delete</Button>
          <Button variant="link">Link</Button>
          <Button disabled>Disabled</Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="xs">xs</Button>
          <Button size="sm">sm</Button>
          <Button>default</Button>
          <Button size="lg">lg</Button>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="icon"
                  variant="outline"
                  aria-label="Start timer"
                />
              }
            >
              <TimerIcon />
            </TooltipTrigger>
            <TooltipContent>Start timer</TooltipContent>
          </Tooltip>
        </div>
      </Section>

      <Section title="Badges">
        <div className="flex flex-wrap gap-2">
          <Badge>Default</Badge>
          <Badge variant="secondary">Secondary</Badge>
          <Badge variant="outline">Outline</Badge>
          <Badge variant="destructive">Destructive</Badge>
        </div>
      </Section>

      <Section title="Form controls">
        <div className="grid max-w-xl gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="title">Title</Label>
            <Input id="title" placeholder="What needs to be done?" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>Status</Label>
            <Select items={statuses} defaultValue="in_progress">
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {statuses.map((status) => (
                  <SelectItem key={status.value} value={status.value}>
                    {status.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="description">Description</Label>
            <Textarea id="description" placeholder="Markdown supported later" />
          </div>
          <Label className="flex items-center gap-2">
            <Checkbox defaultChecked /> Billable
          </Label>
          <Label className="flex items-center gap-2">
            <Switch defaultChecked /> Email notifications
          </Label>
          <Input aria-invalid placeholder="Invalid input" />
        </div>
      </Section>

      <Section title="Card, tabs, table (compact)">
        <Card>
          <CardHeader>
            <CardTitle>ACME GmbH · Data Discovery</CardTitle>
            <CardDescription>Time entries this week</CardDescription>
            <CardAction>
              <Badge variant="secondary">{formatDuration(240)}</Badge>
            </CardAction>
          </CardHeader>
          <CardContent>
            <Tabs defaultValue="entries">
              <TabsList>
                <TabsTrigger value="entries">Entries</TabsTrigger>
                <TabsTrigger value="tasks">Tasks</TabsTrigger>
              </TabsList>
              <TabsContent value="entries">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Task</TableHead>
                      <TableHead>Person</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead className="text-right">Time</TableHead>
                      <TableHead className="text-right">Value</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {entries.map((entry) => (
                      <TableRow key={entry.task}>
                        <TableCell>{entry.task}</TableCell>
                        <TableCell>{entry.person}</TableCell>
                        <TableCell className="font-mono">
                          {formatDate(entry.date)}
                        </TableCell>
                        <TableCell className="text-right font-mono">
                          {formatDuration(entry.min)}
                        </TableCell>
                        <TableCell className="text-right font-mono">
                          {formatEuro(entry.cents)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TabsContent>
              <TabsContent
                value="tasks"
                className="text-muted-foreground text-sm"
              >
                Task list comes in Phase 1.
              </TabsContent>
            </Tabs>
          </CardContent>
          <CardFooter className="gap-2">
            <Dialog>
              <DialogTrigger render={<Button variant="outline" />}>
                Open dialog
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Archive project?</DialogTitle>
                  <DialogDescription>
                    Archived projects stay in reports but disappear from lists.
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <DialogClose render={<Button variant="outline" />}>
                    Cancel
                  </DialogClose>
                  <Button>Archive</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" />}>
                Menu
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuLabel>Task</DropdownMenuLabel>
                <DropdownMenuItem>Edit</DropdownMenuItem>
                <DropdownMenuItem>Duplicate</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive">
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Separator orientation="vertical" className="h-6" />
            <Button
              variant="secondary"
              onClick={() => toast.success("Time entry saved")}
            >
              Show toast
            </Button>
          </CardFooter>
        </Card>
      </Section>
    </main>
  )
}
