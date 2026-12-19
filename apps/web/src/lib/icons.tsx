"use client";

/**
 * Hugeicons adapter layer.
 *
 * The web app renders Hugeicons (Stroke Rounded, free set) through
 * `@hugeicons/react`'s `HugeiconsIcon` wrapper, exposed under the familiar
 * Remix-style names (`RiDashboardLine`, …) so existing call sites keep
 * working unchanged. Icons accept the Remix-style props (`className`,
 * `aria-hidden`, `size`, `color`, `strokeWidth`); a Tailwind `size-*` /
 * `w-*` class is translated into Hugeicons' numeric `size` prop so the
 * rendered box matches the previous Remix sizing exactly.
 */
import { forwardRef, type ComponentType } from "react";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  Add01Icon,
  Alert01Icon,
  AirplaneTakeOff01Icon,
  Analytics01Icon,
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Attachment01Icon,
  BankIcon,
  BarChartIcon,
  BoldIcon,
  Book02Icon,
  BookOpen01Icon,
  Briefcase01Icon,
  Building01Icon,
  Calendar01Icon,
  CalendarCheck01Icon,
  Chart01Icon,
  ChartColumnIcon,
  ChartHistogramIcon,
  ChartLineData01Icon,
  Cancel01Icon,
  CancelCircleIcon,
  ClipboardIcon,
  ClipboardListIcon,
  Clock01Icon,
  ComputerIcon,
  DashboardSquare01Icon,
  Database01Icon,
  Delete01Icon,
  DollarCircleIcon,
  Download01Icon,
  Edit01Icon,
  Exchange01Icon,
  ExternalLinkIcon,
  EyeIcon,
  File01Icon,
  FileCheckIcon,
  FileSpreadsheetIcon,
  FilterIcon,
  Flag01Icon,
  FlaskConicalIcon,
  FloppyDiskIcon,
  GiftIcon,
  GitBranchIcon,
  GraduationCapIcon,
  Grid2x2Icon,
  GridViewIcon,
  HeartPulseIcon,
  HeartHandshakeIcon,
  HierarchyIcon,
  HistoryIcon,
  HourglassIcon,
  Image01Icon,
  InboxIcon,
  Invoice01Icon,
  InformationCircleIcon,
  InputTextIcon,
  ItalicIcon,
  KanbanIcon,
  Key01Icon,
  Layers01Icon,
  Link01Icon,
  ListOrderedIcon,
  LockIcon,
  Login01Icon,
  Logout01Icon,
  Mail01Icon,
  MailSend01Icon,
  Medal01Icon,
  Medicine01Icon,
  Megaphone01Icon,
  Menu01Icon,
  Message01Icon,
  MessageQuestionIcon,
  Moon01Icon,
  Notification01Icon,
  PaletteIcon,
  PasswordValidationIcon,
  Pdf01Icon,
  Pen01Icon,
  PencilEdit01Icon,
  PillsTabletIcon,
  PlayIcon,
  Refresh01Icon,
  RupeeCircleIcon,
  School01Icon,
  Settings01Icon,
  Settings02Icon,
  ShieldCheckIcon,
  ShieldKeyIcon,
  ShieldUserIcon,
  SidebarLeft01Icon,
  SidebarRight01Icon,
  SourceCodeIcon,
  StarIcon,
  StethoscopeIcon,
  Sun01Icon,
  Tag01Icon,
  TaskDone01Icon,
  TentIcon,
  Tick01Icon,
  UnderlineIcon,
  Upload01Icon,
  User02Icon,
  UserIcon,
  UserAdd01Icon,
  UserGroupIcon,
  UserLove01Icon,
  UserStar01Icon,
  WorkflowSquare01Icon,
} from "@hugeicons/core-free-icons";

export interface IconProps {
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
  size?: number | string;
  color?: string;
  strokeWidth?: number | string;
}

export type RemixiconComponentType = ComponentType<IconProps>;

function sizeFromClassName(className?: string): number | undefined {
  if (!className) return undefined;
  const match =
    className.match(/\bsize-(\d+(?:\.\d+)?)\b/) ??
    className.match(/\bw-(\d+(?:\.\d+)?)\b/);
  return match ? parseFloat(match[1]) * 4 : undefined;
}

function createHugeIcon(icon: IconSvgElement): RemixiconComponentType {
  const HugeIcon = forwardRef<SVGSVGElement, IconProps>(function HugeIcon(
    { className, "aria-hidden": ariaHidden, size, color, strokeWidth },
    ref,
  ) {
    return (
      <HugeiconsIcon
        ref={ref}
        icon={icon}
        className={className}
        aria-hidden={ariaHidden}
        size={size ?? sizeFromClassName(className)}
        color={color}
        strokeWidth={
          typeof strokeWidth === "string"
            ? Number(strokeWidth)
            : (strokeWidth ?? 1.5)
        }
      />
    );
  });
  return HugeIcon;
}

export const RiAddLine = createHugeIcon(Add01Icon);
export const RiAlertLine = createHugeIcon(Alert01Icon);
export const RiApps2Line = createHugeIcon(GridViewIcon);
export const RiArrowDownSLine = createHugeIcon(ArrowDown01Icon);
export const RiArrowLeftLine = createHugeIcon(ArrowLeft01Icon);
export const RiArrowRightLine = createHugeIcon(ArrowRight01Icon);
export const RiAttachment2 = createHugeIcon(Attachment01Icon);
export const RiBankLine = createHugeIcon(BankIcon);
export const RiBarChartLine = createHugeIcon(BarChartIcon);
export const RiBillLine = createHugeIcon(Invoice01Icon);
export const RiBold = createHugeIcon(BoldIcon);
export const RiBook2Line = createHugeIcon(Book02Icon);
export const RiBookOpenLine = createHugeIcon(BookOpen01Icon);
export const RiBriefcaseLine = createHugeIcon(Briefcase01Icon);
export const RiBuilding2Line = createHugeIcon(Building01Icon);
export const RiCalendarCheckLine = createHugeIcon(CalendarCheck01Icon);
export const RiCalendarEventLine = createHugeIcon(Calendar01Icon);
export const RiCalendarLine = createHugeIcon(Calendar01Icon);
export const RiCapsuleLine = createHugeIcon(Medicine01Icon);
export const RiCheckDoubleLine = createHugeIcon(TaskDone01Icon);
export const RiCheckLine = createHugeIcon(Tick01Icon);
export const RiClipboardLine = createHugeIcon(ClipboardIcon);
export const RiCloseCircleLine = createHugeIcon(CancelCircleIcon);
export const RiCloseLine = createHugeIcon(Cancel01Icon);
export const RiCodeSSlashLine = createHugeIcon(SourceCodeIcon);
export const RiColumnChartLine = createHugeIcon(ChartColumnIcon);
export const RiComputerLine = createHugeIcon(ComputerIcon);
export const RiDashboardLine = createHugeIcon(DashboardSquare01Icon);
export const RiDatabase2Line = createHugeIcon(Database01Icon);
export const RiDeleteBinLine = createHugeIcon(Delete01Icon);
export const RiDownloadLine = createHugeIcon(Download01Icon);
export const RiEditLine = createHugeIcon(PencilEdit01Icon);
export const RiExchangeLine = createHugeIcon(Exchange01Icon);
export const RiExternalLinkLine = createHugeIcon(ExternalLinkIcon);
export const RiEyeLine = createHugeIcon(EyeIcon);
export const RiFileCheckLine = createHugeIcon(FileCheckIcon);
export const RiFileExcel2Line = createHugeIcon(FileSpreadsheetIcon);
export const RiFileList3Line = createHugeIcon(ClipboardListIcon);
export const RiFilePdf2Line = createHugeIcon(Pdf01Icon);
export const RiFileTextLine = createHugeIcon(File01Icon);
export const RiFilter3Line = createHugeIcon(FilterIcon);
export const RiFlagLine = createHugeIcon(Flag01Icon);
export const RiFlaskLine = createHugeIcon(FlaskConicalIcon);
export const RiFlightTakeoffLine = createHugeIcon(AirplaneTakeOff01Icon);
export const RiFlowChart = createHugeIcon(WorkflowSquare01Icon);
export const RiGiftLine = createHugeIcon(GiftIcon);
export const RiGitBranchLine = createHugeIcon(GitBranchIcon);
export const RiGraduationCapLine = createHugeIcon(GraduationCapIcon);
export const RiGridLine = createHugeIcon(Grid2x2Icon);
export const RiGroupLine = createHugeIcon(UserGroupIcon);
export const RiHeartHandshakeLine = createHugeIcon(HeartHandshakeIcon);
export const RiHeartPulseLine = createHugeIcon(HeartPulseIcon);
export const RiHistogramLine = createHugeIcon(ChartHistogramIcon);
export const RiHistoryLine = createHugeIcon(HistoryIcon);
export const RiHourglassLine = createHugeIcon(HourglassIcon);
export const RiImageLine = createHugeIcon(Image01Icon);
export const RiInboxLine = createHugeIcon(InboxIcon);
export const RiInformationLine = createHugeIcon(InformationCircleIcon);
export const RiInputField = createHugeIcon(InputTextIcon);
export const RiItalic = createHugeIcon(ItalicIcon);
export const RiKanbanView = createHugeIcon(KanbanIcon);
export const RiKey2Line = createHugeIcon(Key01Icon);
export const RiLinksLine = createHugeIcon(Link01Icon);
export const RiLineChartLine = createHugeIcon(ChartLineData01Icon);
export const RiListOrdered = createHugeIcon(ListOrderedIcon);
export const RiLockLine = createHugeIcon(LockIcon);
export const RiLockPasswordLine = createHugeIcon(PasswordValidationIcon);
export const RiLoginBoxLine = createHugeIcon(Login01Icon);
export const RiLogoutBoxLine = createHugeIcon(Logout01Icon);
export const RiLogoutBoxRLine = createHugeIcon(Logout01Icon);
export const RiMailLine = createHugeIcon(Mail01Icon);
export const RiMedalLine = createHugeIcon(Medal01Icon);
export const RiMegaphoneLine = createHugeIcon(Megaphone01Icon);
export const RiMenuFoldLine = createHugeIcon(SidebarLeft01Icon);
export const RiMenuLine = createHugeIcon(Menu01Icon);
export const RiMenuUnfoldLine = createHugeIcon(SidebarRight01Icon);
export const RiMessage3Line = createHugeIcon(Message01Icon);
export const RiMoneyDollarCircleLine = createHugeIcon(DollarCircleIcon);
export const RiMoneyRupeeCircleLine = createHugeIcon(RupeeCircleIcon);
export const RiMoonLine = createHugeIcon(Moon01Icon);
export const RiNotification3Line = createHugeIcon(Notification01Icon);
export const RiOrganizationChart = createHugeIcon(HierarchyIcon);
export const RiPaletteLine = createHugeIcon(PaletteIcon);
export const RiPenNibLine = createHugeIcon(Pen01Icon);
export const RiPlayLine = createHugeIcon(PlayIcon);
export const RiPriceTag3Line = createHugeIcon(Tag01Icon);
export const RiQuestionAnswerLine = createHugeIcon(MessageQuestionIcon);
export const RiRefreshLine = createHugeIcon(Refresh01Icon);
export const RiSave3Line = createHugeIcon(FloppyDiskIcon);
export const RiSchoolLine = createHugeIcon(School01Icon);
export const RiSendPlane2Line = createHugeIcon(MailSend01Icon);
export const RiSendPlaneLine = createHugeIcon(MailSend01Icon);
export const RiSettings2Line = createHugeIcon(Settings02Icon);
export const RiSettings3Line = createHugeIcon(Settings01Icon);
export const RiShieldCheckLine = createHugeIcon(ShieldCheckIcon);
export const RiShieldKeyholeLine = createHugeIcon(ShieldKeyIcon);
export const RiShieldUserLine = createHugeIcon(ShieldUserIcon);
export const RiStackLine = createHugeIcon(Layers01Icon);
export const RiStarLine = createHugeIcon(StarIcon);
export const RiStethoscopeLine = createHugeIcon(StethoscopeIcon);
export const RiSunLine = createHugeIcon(Sun01Icon);
export const RiTeamLine = createHugeIcon(UserGroupIcon);
export const RiTentLine = createHugeIcon(TentIcon);
export const RiTabletsLine = createHugeIcon(PillsTabletIcon);
export const RiTimeLine = createHugeIcon(Clock01Icon);
export const RiUnderline = createHugeIcon(UnderlineIcon);
export const RiUploadLine = createHugeIcon(Upload01Icon);
export const RiUser3Line = createHugeIcon(User02Icon);
export const RiUserAddLine = createHugeIcon(UserAdd01Icon);
export const RiUserHeartLine = createHugeIcon(UserLove01Icon);
export const RiUserLine = createHugeIcon(UserIcon);
export const RiUserStarLine = createHugeIcon(UserStar01Icon);

// Additional Hugeicons used directly by newer code.
export { Analytics01Icon, Chart01Icon, Edit01Icon, UserGroupIcon, UserIcon };
