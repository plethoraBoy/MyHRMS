"use client";

import { useState } from "react";

import { RiAddLine, RiBold, RiItalic, RiUnderline, RiMailLine } from "@/lib/icons";
import { Time } from "@internationalized/date";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { ButtonGroup, ButtonGroupItem } from "@workspace/ui/components/base/buttons/button-group";
import { IconButton } from "@workspace/ui/components/base/buttons/icon-button";
import { LinkButton } from "@workspace/ui/components/base/buttons/link-button";
import { Checkbox } from "@workspace/ui/components/base/checkbox/checkbox";
import { CheckboxCard } from "@workspace/ui/components/base/checkbox/checkbox-card";
import { Switch } from "@workspace/ui/components/base/switch/switch";
import { SwitchCard } from "@workspace/ui/components/base/switch/switch-card";
import { Radio, RadioGroup } from "@workspace/ui/components/base/radio/radio";
import { RadioCard } from "@workspace/ui/components/base/radio/radio-card";
import { Slider, RangeSlider } from "@workspace/ui/components/base/slider/slider";
import { NumberField } from "@workspace/ui/components/base/number-field/number-field";
import { TimeField } from "@workspace/ui/components/base/time-field/time-field";
import { ProgressBar, ProgressCircle } from "@workspace/ui/components/base/progress/progress";
import { Meter } from "@workspace/ui/components/base/meter/meter";
import { Spinner } from "@workspace/ui/components/base/spinner/spinner";
import { SegmentedControl, SegmentedControlItem } from "@workspace/ui/components/base/segmented-control/segmented-control";
import { Accordion, AccordionItem } from "@workspace/ui/components/base/accordion/accordion";
import { Tag, TagGroup } from "@workspace/ui/components/base/tag-group/tag-group";
import { Kbd } from "@workspace/ui/components/base/kbd/kbd";
import { Divider } from "@workspace/ui/components/base/divider/divider";
import { StatusDot } from "@workspace/ui/components/base/badges/status-dot";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { Counter } from "@workspace/ui/components/base/badges/counter";
import { Avatar } from "@workspace/ui/components/base/avatar/avatar";
import { Input } from "@workspace/ui/components/base/input/input";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
import { SearchField } from "@workspace/ui/components/base/search-field/search-field";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { DatePicker } from "@workspace/ui/components/base/date-picker/date-picker";
import { Pagination } from "@workspace/ui/components/base/pagination/pagination";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { Table, TableBody, TableCell, TableColumn, TableHeader, TableRow } from "@workspace/ui/components/base/table/table";
import { InputOtp } from "@workspace/ui/components/base/input-otp/input-otp";
import { SocialButton } from "@workspace/ui/components/base/social-button/social-button";
import { Drawer, DrawerBody, DrawerHeader, DrawerTrigger } from "@workspace/ui/components/base/drawer/drawer";
import { Popover, PopoverHeader, PopoverTrigger } from "@workspace/ui/components/base/popover/popover";
import { Dropdown, DropdownItem, DropdownPopover, DropdownTrigger } from "@workspace/ui/components/base/dropdown/dropdown";
import { Toaster, toast } from "@workspace/ui/components/base/toast/toast";
import { Notification } from "@workspace/ui/components/base/notification/notification";
import { Announcement } from "@workspace/ui/components/base/announcement/announcement";
import { Breadcrumb, BreadcrumbItem } from "@workspace/ui/components/base/breadcrumb/breadcrumb";
import { Carousel, CarouselItem } from "@workspace/ui/components/base/carousel/carousel";
import { TreeView, TreeViewItem } from "@workspace/ui/components/base/tree-view/tree-view";
import { ColorWell } from "@workspace/ui/components/base/color-picker/color-picker";
import { DateCalendar } from "@workspace/ui/components/base/date-picker/date-calendar";
import { DateRangePicker } from "@workspace/ui/components/base/date-picker/date-range-picker";
import { FileUpload } from "@workspace/ui/components/base/file-upload/file-upload";
import { ComboBox, ComboBoxItem } from "@workspace/ui/components/base/combobox/combobox";
import { CommandPalette, CommandPaletteItem, CommandPaletteSection } from "@workspace/ui/components/base/command-palette/command-palette";
import { ContextMenu, ContextMenuItem, ContextMenuTrigger } from "@workspace/ui/components/base/context-menu/context-menu";
import { TokenInput } from "@workspace/ui/components/base/token-input/token-input";
import { MeetingScheduler } from "@workspace/ui/components/base/date-picker/meeting-scheduler";
import { CloseButton } from "@workspace/ui/components/base/buttons/close-button";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";

/** Selection, numeric, progress, button and content components in one place. */
export function ComponentGallery() {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [galleryPage, setGalleryPage] = useState(1);
  return (
    <>
      <SectionCard title="Form controls" description="Inputs, selects and pickers.">
        <div className="grid grid-cols-1 gap-4 p-5 md:grid-cols-2">
          <Input label="Text input" placeholder="you@company.com" />
          <Input label="With error" isInvalid errorMessage="This field is required" defaultValue="bad value" />
          <SearchField aria-label="Search" placeholder="Search employees" />
          <Select label="Select" defaultSelectedKey="one">
            <SelectItem id="one">Option one</SelectItem>
            <SelectItem id="two">Option two</SelectItem>
            <SelectItem id="three">Option three</SelectItem>
          </Select>
          <DatePicker aria-label="Date" />
          <Textarea label="Textarea" rows={2} placeholder="Notes…" />
        </div>
      </SectionCard>

      <SectionCard title="Selection controls" description="Checkbox, switch and radio family.">
        <div className="flex flex-col gap-5 p-5">
          <div className="flex flex-wrap items-center gap-6">
            <Checkbox defaultSelected>Remember me</Checkbox>
            <Checkbox isDisabled>Disabled</Checkbox>
            <Switch defaultSelected>Email notifications</Switch>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <CheckboxCard title="Auto-approve" description="Skip approval under 2 days." />
            <SwitchCard
              title="Two-factor"
              description="Require a code at sign-in."
              icon={RiMailLine}
            />
          </div>

          <RadioGroup aria-label="Employment type" defaultValue="full">
            <div className="flex flex-wrap items-center gap-6">
              <Radio value="full">Full time</Radio>
              <Radio value="part">Part time</Radio>
              <Radio value="contract">Contract</Radio>
            </div>
          </RadioGroup>

          <RadioGroup aria-label="Leave policy" defaultValue="standard">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <RadioCard value="standard" title="Standard" description="Accrual opens at full entitlement." />
              <RadioCard value="custom" title="Custom" description="HR sets opening balances manually." />
            </div>
          </RadioGroup>
        </div>
      </SectionCard>

      <SectionCard title="Numeric inputs" description="Sliders, steppers and time.">
        <div className="grid grid-cols-1 gap-6 p-5 md:grid-cols-2">
          <Slider label="Opacity" defaultValue={60} />
          <RangeSlider label="Working hours" defaultValue={[9, 18]} minValue={0} maxValue={24} />
          <NumberField label="Seats" defaultValue={5} minValue={1} maxValue={50} />
          <TimeField label="Shift start" defaultValue={new Time(9, 30)} />
        </div>
      </SectionCard>

      <SectionCard title="Progress and status" description="Determinate, indeterminate and meters.">
        <div className="flex flex-col gap-5 p-5">
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <ProgressBar label="Payroll processing" value={64} />
            <ProgressBar label="Syncing" isIndeterminate />
            <Meter label="Storage" value={78} tone="warning" />
            <Meter label="Seats used" value={42} variant="dashes" />
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <ProgressCircle aria-label="Profile completeness" value={72} />
            <Spinner size="sm" />
            <Spinner size="lg" />
            <div className="flex items-center gap-2 text-body-2-medium text-text-secondary">
              <StatusDot color="green" /> Online
            </div>
            <div className="flex items-center gap-2 text-body-2-medium text-text-secondary">
              <StatusDot color="yellow" /> Pending
            </div>
            <div className="flex items-center gap-2 text-body-2-medium text-text-secondary">
              <StatusDot color="indigo" /> Remote
            </div>
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Buttons and actions" description="Icon, link, grouped and segmented.">
        <div className="flex flex-col gap-5 p-5">
          <div className="flex flex-wrap items-center gap-3">
            <IconButton icon={RiAddLine} aria-label="Add" onClick={() => toast.info("Design-system specimen")} />
            <Button variant="secondary" onClick={() => toast.info("Design-system specimen")}>Documentation</Button>
            <ButtonGroup aria-label="Text formatting">
              <ButtonGroupItem selected>
                <RiBold className="size-4" aria-hidden />
              </ButtonGroupItem>
              <ButtonGroupItem>
                <RiItalic className="size-4" aria-hidden />
              </ButtonGroupItem>
              <ButtonGroupItem>
                <RiUnderline className="size-4" aria-hidden />
              </ButtonGroupItem>
            </ButtonGroup>
          </div>
          <SegmentedControl aria-label="Range" defaultSelectedKeys={["week"]}>
            <SegmentedControlItem id="week">Week</SegmentedControlItem>
            <SegmentedControlItem id="month">Month</SegmentedControlItem>
            <SegmentedControlItem id="year">Year</SegmentedControlItem>
          </SegmentedControl>
        </div>
      </SectionCard>

      <SectionCard title="Content and disclosure" description="Accordion, tags, keyboard hints, OTP and social.">
        <div className="flex flex-col gap-5 p-5">
          <Accordion defaultExpandedKeys={["policy"]}>
            <AccordionItem key="policy" title="Leave policy" description="How balances are calculated.">
              <p className="pb-3 text-body-2-regular text-text-secondary">
                Working days are Monday to Friday. Balances open on first application and are
                re-checked at approval.
              </p>
            </AccordionItem>
            <AccordionItem key="security" title="Security">
              <p className="pb-3 text-body-2-regular text-text-secondary">
                Passwords are hashed with Argon2id; sessions are signed JWTs.
              </p>
            </AccordionItem>
          </Accordion>

          <TagGroup label="Skills">
            <Tag color="blue">React</Tag>
            <Tag color="purple">Rust</Tag>
            <Tag color="lime">PostgreSQL</Tag>
          </TagGroup>

          <div className="flex items-center gap-2 text-body-2-regular text-text-secondary">
            Press <Kbd>⌘</Kbd> <Kbd>K</Kbd> to search
          </div>

          <InputOtp length={6} aria-label="One-time code" />

          <div className="flex flex-wrap items-center gap-3">
            <SocialButton brand="google" />
            <SocialButton brand="github" />
            <SocialButton brand="microsoft" />
          </div>

          <Divider>Section divider</Divider>
        </div>
      </SectionCard>

      <SectionCard title="Overlays, menus and feedback" description="Popover, dropdown, drawer, toast and banners.">
        <div className="flex flex-col gap-5 p-5">
          <Breadcrumb>
            <BreadcrumbItem href="/">HR</BreadcrumbItem>
            <BreadcrumbItem href="/employees">Employees</BreadcrumbItem>
            <BreadcrumbItem current>Ada Lovelace</BreadcrumbItem>
          </Breadcrumb>

          <div className="flex flex-wrap items-center gap-3">
            <PopoverTrigger>
              <Button variant="secondary">Open popover</Button>
              <Popover aria-label="Details">
                <PopoverHeader title="Details" description="Anchored content follows the trigger." />
                <div className="p-4 text-body-2-regular text-text-secondary">
                  Any content can live here, like filters or a quick summary.
                </div>
              </Popover>
            </PopoverTrigger>

            <Dropdown>
              <DropdownTrigger>Actions</DropdownTrigger>
              <DropdownPopover aria-label="Actions">
                <DropdownItem>Edit</DropdownItem>
                <DropdownItem>Duplicate</DropdownItem>
                <DropdownItem>Archive</DropdownItem>
              </DropdownPopover>
            </Dropdown>

            <DrawerTrigger>
              <Button variant="secondary">Open drawer</Button>
              <Drawer aria-label="Filters">
                <DrawerHeader title="Filters" description="Refine the employee list." />
                <DrawerBody>
                  <p className="text-body-2-regular text-text-secondary">
                    A drawer holds secondary content without leaving the page.
                  </p>
                </DrawerBody>
              </Drawer>
            </DrawerTrigger>

            <Button variant="secondary" onClick={() => toast.success("Specimen toast. No theme was changed.")}>
              Show toast
            </Button>
            <Toaster />
          </div>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <Notification
              title="Payroll completed"
              description="December payslips are ready for review."
              status="success"
              timestamp="2m ago"
            />
            <Notification
              title="Document expiring"
              description="A passport expires in 14 days."
              status="information"
              timestamp="1h ago"
            />
          </div>

          <Announcement
            title="New attendance policy"
            description="The grace period changed to 10 minutes from December."
            actionLabel="View policy"
            dismissible
          />
        </div>
      </SectionCard>

      <SectionCard title="Data display" description="Chips, avatars, tables and pagination.">
        <div className="flex flex-col gap-4 p-5">
          <div className="flex flex-wrap items-center gap-2">
            <Chip variant="subtle" color="lime">approved</Chip>
            <Chip variant="subtle" color="yellow">pending</Chip>
            <Chip variant="subtle" color="rose">rejected</Chip>
            <Chip variant="subtle" color="blue">info</Chip>
            <Chip variant="bold" color="neutral">neutral</Chip>
            <Avatar size="md" initials="AL" />
            <Counter>12</Counter>
          </div>

          <Table size="sm" aria-label="Preview table">
            <TableHeader>
              <TableColumn isRowHeader>Employee</TableColumn>
              <TableColumn>Department</TableColumn>
              <TableColumn>Status</TableColumn>
            </TableHeader>
            <TableBody>
              <TableRow id="1">
                <TableCell>Ada Lovelace</TableCell>
                <TableCell>Engineering</TableCell>
                <TableCell><Chip variant="subtle" color="lime">active</Chip></TableCell>
              </TableRow>
              <TableRow id="2">
                <TableCell>Grace Hopper</TableCell>
                <TableCell>Engineering</TableCell>
                <TableCell><Chip variant="subtle" color="yellow">probation</Chip></TableCell>
              </TableRow>
            </TableBody>
          </Table>

          <Pagination page={galleryPage} totalPages={5} onChange={setGalleryPage} />

          <div className="flex flex-col gap-2 border-t border-separator-border pt-4">
            <p className="text-caption-1-semibold text-text-tertiary">Loading states</p>
            <Skeleton shape="text" className="w-2/3" />
            <Skeleton shape="text" className="w-1/2" />
            <Skeleton className="h-16 w-full rounded-2xl" />
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Data, dates and files" description="Carousel, tree, colour, calendars and upload.">
        <div className="grid grid-cols-1 gap-6 p-5 lg:grid-cols-2">
          <div className="flex flex-col gap-3">
            <Carousel aria-label="Highlights" showArrows showDots>
              <CarouselItem>
                <div className="flex h-28 items-center justify-center rounded-2xl bg-background-secondary-default text-body-medium text-text-secondary">
                  Slide one
                </div>
              </CarouselItem>
              <CarouselItem>
                <div className="flex h-28 items-center justify-center rounded-2xl bg-background-secondary-default text-body-medium text-text-secondary">
                  Slide two
                </div>
              </CarouselItem>
              <CarouselItem>
                <div className="flex h-28 items-center justify-center rounded-2xl bg-background-secondary-default text-body-medium text-text-secondary">
                  Slide three
                </div>
              </CarouselItem>
            </Carousel>

            <TreeView aria-label="Organization" defaultExpandedKeys={["eng"]}>
              <TreeViewItem id="eng" label="Engineering">
                <TreeViewItem id="platform" label="Platform" />
                <TreeViewItem id="product" label="Product" />
              </TreeViewItem>
              <TreeViewItem id="people" label="People" />
            </TreeView>
          </div>

          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <ColorWell aria-label="Brand colour" defaultValue="#3b82f6" />
              <ColorWell aria-label="Accent colour" defaultValue="#16a34a" showAlpha />
            </div>
            {/* Fixed-width month panel: scroll inside its cell rather than widen the page. */}
            <div className="max-w-full overflow-x-auto">
              <DateCalendar aria-label="Calendar date" />
            </div>
            <DateRangePicker aria-label="Date range" />
            <ComboBox
              label="Assign to"
              defaultItems={[
                { id: "ada", name: "Ada Lovelace" },
                { id: "grace", name: "Grace Hopper" },
                { id: "alan", name: "Alan Turing" },
              ]}
            >
              {(item: { id: string; name: string }) => (
                <ComboBoxItem id={item.id}>{item.name}</ComboBoxItem>
              )}
            </ComboBox>
            <FileUpload allowedExtensions={["pdf", "png", "csv"]} maxBytes={5 * 1024 * 1024} />
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Advanced interactions" description="Command palette, context menu, token input, scheduler.">
        <div className="flex flex-col gap-5 p-5">
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" onClick={() => setPaletteOpen(true)}>
              Open command palette
            </Button>
            <CommandPalette
              isOpen={paletteOpen}
              onOpenChange={setPaletteOpen}
              shortcut={false}
              placeholder="Search actions…"
            >
              <CommandPaletteSection title="Navigate">
                <CommandPaletteItem id="employees" description="Employee directory" shortcut="G E">
                  Go to employees
                </CommandPaletteItem>
                <CommandPaletteItem id="leave" description="Requests and approvals" shortcut="G L">
                  Go to leave
                </CommandPaletteItem>
              </CommandPaletteSection>
              <CommandPaletteSection title="Create">
                <CommandPaletteItem id="new-employee" description="Open the create form">
                  New employee
                </CommandPaletteItem>
              </CommandPaletteSection>
            </CommandPalette>

            <CloseButton aria-label="Dismiss" />
          </div>

          <ContextMenuTrigger>
            <div className="flex h-24 items-center justify-center rounded-2xl border border-dashed border-border-button-default text-body-2-regular text-text-tertiary">
              Right-click for a context menu
            </div>
            <ContextMenu aria-label="Row actions">
              <ContextMenuItem id="edit">Edit record</ContextMenuItem>
              <ContextMenuItem id="duplicate">Duplicate</ContextMenuItem>
              <ContextMenuItem id="archive" variant="danger">Archive</ContextMenuItem>
            </ContextMenu>
          </ContextMenuTrigger>

          <TokenInput placeholder="Type a message, @ to mention someone…" />

          <MeetingScheduler aria-label="Schedule a meeting" />
        </div>
      </SectionCard>
    </>
  );
}
