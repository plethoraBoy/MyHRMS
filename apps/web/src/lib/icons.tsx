"use client";

/**
 * mx-icons adapter layer.
 *
 * The web app renders icons from `mx-icons` (https://mx-icons.vercel.app/)
 * exposed under the familiar Remix-style names (`RiDashboardLine`, .) so
 * existing call sites keep working unchanged. Icons accept the Remix-style
 * props (`className`, `aria-hidden`, `size`, `color`, `strokeWidth`); a
 * Tailwind `size-*` / `w-*` class is translated into a numeric `size` prop so
 * the rendered box matches the previous sizing exactly.
 */
import { forwardRef, type ComponentType, type SVGProps } from "react";
import {
  AddLinear,
  AirplaneLinear,
  ArrowDown2Linear,
  ArrowLeftLinear,
  ArrowRightLinear,
  ArrowSwapHorizontalLinear,
  BillLinear,
  BookLinear,
  BookmarkLinear,
  BriefcaseLinear,
  Buildings2Linear,
  CalendarLinear,
  CalendarTickLinear,
  CardLinear,
  CategoryLinear,
  Chart2Linear,
  ChartLinear,
  ChartSquareLinear,
  ClipboardTextLinear,
  ClockLinear,
  CloseCircleLinear,
  CloseSquareLinear,
  CodeLinear,
  ColorSwatchLinear,
  DangerLinear,
  DataLinear,
  DirectInboxLinear,
  DocumentDownloadLinear,
  DocumentTextLinear,
  DocumentUploadLinear,
  DollarCircleLinear,
  Edit2Linear,
  Element2Linear,
  Element3Linear,
  Element4Linear,
  ExportLinear,
  EyeLinear,
  FilterLinear,
  FlagLinear,
  FlashLinear,
  GalleryLinear,
  GiftLinear,
  GlassLinear,
  GraphLinear,
  HealthLinear,
  HeartAddLinear,
  HeartLinear,
  HierarchyLinear,
  InfoCircleLinear,
  KeyLinear,
  LayerLinear,
  Link2Linear,
  LinkLinear,
  LockLinear,
  LoginLinear,
  LogoutLinear,
  MedalStarLinear,
  MenuLinear,
  MessageLinear,
  MessageQuestionLinear,
  MonitorLinear,
  MoonLinear,
  MoreCircleLinear,
  Money4Linear,
  NoteLinear,
  NotificationLinear,
  PaperclipLinear,
  PasswordCheckLinear,
  PenToolLinear,
  PeopleLinear,
  PlayLinear,
  RefreshLinear,
  RouteSquareLinear,
  Save2Linear,
  SearchNormal1Linear,
  SecurityUserLinear,
  Send2Linear,
  Setting2Linear,
  SettingsLinear,
  ShieldSecurityLinear,
  ShieldTickLinear,
  SidebarLeftLinear,
  SidebarRightLinear,
  SmsLinear,
  SortLinear,
  SpeakerLinear,
  StarLinear,
  SunLinear,
  TagLinear,
  TaskLinear,
  TaskSquareLinear,
  TeacherLinear,
  TextBoldLinear,
  TextItalicLinear,
  TextUnderlineLinear,
  TickCircleLinear,
  TickSquareLinear,
  TimerLinear,
  TrashLinear,
  UserAddLinear,
  UserLinear,
  WalletMoneyLinear,
} from "mx-icons";

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, "ref" | "color" | "size" | "strokeWidth"> {
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
  size?: number | string;
  color?: string;
  strokeWidth?: number | string;
}

export type RemixiconComponentType = ComponentType<IconProps>;

type MxIconComponent = ComponentType<{
  size?: number | string;
  color?: string;
  className?: string;
} & Record<string, unknown>>;

function sizeFromClassName(className?: string): number | undefined {
  if (!className) return undefined;
  const match =
    className.match(/\bsize-(\d+(?:\.\d+)?)\b/) ??
    className.match(/\bw-(\d+(?:\.\d+)?)\b/);
  return match ? parseFloat(match[1]) * 4 : undefined;
}

function createMxIcon(Icon: MxIconComponent): RemixiconComponentType {
  const Wrapped = forwardRef<SVGSVGElement, IconProps>(function Wrapped(
    { className, "aria-hidden": ariaHidden, size, color, strokeWidth: _strokeWidth, style, ...rest },
    ref,
  ) {
    const resolvedColor = color ?? "currentColor";
    return (
      <Icon
        ref={ref as never}
        className={className}
        aria-hidden={ariaHidden}
        size={size ?? sizeFromClassName(className)}
        color={resolvedColor}
        // Override mx-icons' internal `style={{color}}` so Tailwind/CSS color classes (e.g. sidebar text-foreground-icon-*) control icon color unless an explicit color prop is provided.
        style={color ? { color: resolvedColor, ...style } : (style ?? {})}
        {...rest}
      />
    );
  });
  return Wrapped;
}

export const RiAddLine = createMxIcon(AddLinear);
export const RiAlertLine = createMxIcon(DangerLinear);
export const RiApps2Line = createMxIcon(Element3Linear);
export const RiArrowDownSLine = createMxIcon(ArrowDown2Linear);
export const RiArrowLeftLine = createMxIcon(ArrowLeftLinear);
export const RiArrowRightLine = createMxIcon(ArrowRightLinear);
export const RiAttachment2 = createMxIcon(PaperclipLinear);
export const RiBankLine = createMxIcon(CardLinear);
export const RiBarChartLine = createMxIcon(Chart2Linear);
export const RiBillLine = createMxIcon(BillLinear);
export const RiBold = createMxIcon(TextBoldLinear);
export const RiBook2Line = createMxIcon(BookLinear);
export const RiBookOpenLine = createMxIcon(NoteLinear);
export const RiBriefcaseLine = createMxIcon(BriefcaseLinear);
export const RiBuilding2Line = createMxIcon(Buildings2Linear);
export const RiCalendarCheckLine = createMxIcon(CalendarTickLinear);
export const RiCalendarEventLine = createMxIcon(CalendarLinear);
export const RiCalendarLine = createMxIcon(CalendarLinear);
export const RiCapsuleLine = createMxIcon(HealthLinear);
export const RiCheckDoubleLine = createMxIcon(TaskSquareLinear);
export const RiCheckLine = createMxIcon(TickCircleLinear);
export const RiClipboardLine = createMxIcon(ClipboardTextLinear);
export const RiCloseCircleLine = createMxIcon(CloseCircleLinear);
export const RiCloseLine = createMxIcon(CloseSquareLinear);
export const RiCodeSSlashLine = createMxIcon(CodeLinear);
export const RiColumnChartLine = createMxIcon(ChartSquareLinear);
export const RiComputerLine = createMxIcon(MonitorLinear);
export const RiDashboardLine = createMxIcon(CategoryLinear);
export const RiDatabase2Line = createMxIcon(DataLinear);
export const RiDeleteBinLine = createMxIcon(TrashLinear);
export const RiDownloadLine = createMxIcon(DocumentDownloadLinear);
export const RiEditLine = createMxIcon(Edit2Linear);
export const RiExchangeLine = createMxIcon(ArrowSwapHorizontalLinear);
export const RiExternalLinkLine = createMxIcon(ExportLinear);
export const RiEyeLine = createMxIcon(EyeLinear);
export const RiFileCheckLine = createMxIcon(DocumentTextLinear);
export const RiFileExcel2Line = createMxIcon(DocumentTextLinear);
export const RiFileList3Line = createMxIcon(ClipboardTextLinear);
export const RiFilePdf2Line = createMxIcon(DocumentTextLinear);
export const RiFileTextLine = createMxIcon(DocumentTextLinear);
export const RiFilter3Line = createMxIcon(FilterLinear);
export const RiFlagLine = createMxIcon(FlagLinear);
export const RiFlaskLine = createMxIcon(GlassLinear);
export const RiFlightTakeoffLine = createMxIcon(AirplaneLinear);
export const RiFlowChart = createMxIcon(RouteSquareLinear);
export const RiGiftLine = createMxIcon(GiftLinear);
export const RiGitBranchLine = createMxIcon(RouteSquareLinear);
export const RiGraduationCapLine = createMxIcon(TeacherLinear);
export const RiGridLine = createMxIcon(Element2Linear);
export const RiGroupLine = createMxIcon(PeopleLinear);
export const RiHeartHandshakeLine = createMxIcon(HeartLinear);
export const RiHeartPulseLine = createMxIcon(HealthLinear);
export const RiHistogramLine = createMxIcon(Chart2Linear);
export const RiHistoryLine = createMxIcon(ClockLinear);
export const RiHourglassLine = createMxIcon(TimerLinear);
export const RiImageLine = createMxIcon(GalleryLinear);
export const RiInboxLine = createMxIcon(DirectInboxLinear);
export const RiInformationLine = createMxIcon(InfoCircleLinear);
export const RiInputField = createMxIcon(ClipboardTextLinear);
export const RiItalic = createMxIcon(TextItalicLinear);
export const RiKanbanView = createMxIcon(Element4Linear);
export const RiKey2Line = createMxIcon(KeyLinear);
export const RiLinksLine = createMxIcon(LinkLinear);
export const RiLineChartLine = createMxIcon(GraphLinear);
export const RiListOrdered = createMxIcon(SortLinear);
export const RiLockLine = createMxIcon(LockLinear);
export const RiLockPasswordLine = createMxIcon(PasswordCheckLinear);
export const RiLoginBoxLine = createMxIcon(LoginLinear);
export const RiLogoutBoxLine = createMxIcon(LogoutLinear);
export const RiLogoutBoxRLine = createMxIcon(LogoutLinear);
export const RiMailLine = createMxIcon(SmsLinear);
export const RiMedalLine = createMxIcon(MedalStarLinear);
export const RiMegaphoneLine = createMxIcon(SpeakerLinear);
export const RiMenuFoldLine = createMxIcon(SidebarLeftLinear);
export const RiMenuLine = createMxIcon(MenuLinear);
export const RiMenuUnfoldLine = createMxIcon(SidebarRightLinear);
export const RiMessage3Line = createMxIcon(MessageLinear);
export const RiMoneyDollarCircleLine = createMxIcon(DollarCircleLinear);
export const RiMoneyRupeeCircleLine = createMxIcon(Money4Linear);
export const RiMoonLine = createMxIcon(MoonLinear);
export const RiNotification3Line = createMxIcon(NotificationLinear);
export const RiOrganizationChart = createMxIcon(HierarchyLinear);
export const RiPaletteLine = createMxIcon(ColorSwatchLinear);
export const RiPenNibLine = createMxIcon(PenToolLinear);
export const RiPlayLine = createMxIcon(PlayLinear);
export const RiPriceTag3Line = createMxIcon(TagLinear);
export const RiQuestionAnswerLine = createMxIcon(MessageQuestionLinear);
export const RiRefreshLine = createMxIcon(RefreshLinear);
export const RiSave3Line = createMxIcon(Save2Linear);
export const RiSchoolLine = createMxIcon(TeacherLinear);
export const RiSendPlane2Line = createMxIcon(Send2Linear);
export const RiSendPlaneLine = createMxIcon(Send2Linear);
export const RiSettings2Line = createMxIcon(Setting2Linear);
export const RiSettings3Line = createMxIcon(SettingsLinear);
export const RiShieldCheckLine = createMxIcon(ShieldTickLinear);
export const RiShieldKeyholeLine = createMxIcon(ShieldSecurityLinear);
export const RiShieldUserLine = createMxIcon(SecurityUserLinear);
export const RiStackLine = createMxIcon(LayerLinear);
export const RiStarLine = createMxIcon(StarLinear);
export const RiStethoscopeLine = createMxIcon(HealthLinear);
export const RiSunLine = createMxIcon(SunLinear);
export const RiTeamLine = createMxIcon(PeopleLinear);
export const RiTentLine = createMxIcon(FlashLinear);
export const RiTabletsLine = createMxIcon(HealthLinear);
export const RiTimeLine = createMxIcon(ClockLinear);
export const RiUnderline = createMxIcon(TextUnderlineLinear);
export const RiUploadLine = createMxIcon(DocumentUploadLinear);
export const RiUser3Line = createMxIcon(UserLinear);
export const RiUserAddLine = createMxIcon(UserAddLinear);
export const RiUserHeartLine = createMxIcon(HeartAddLinear);
export const RiUserLine = createMxIcon(UserLinear);
export const RiUserStarLine = createMxIcon(UserLinear);

// Backwards-compat named exports previously re-exported from hugeicons.
export const Analytics01Icon = GraphLinear;
export const Chart01Icon = ChartLinear;
export const Edit01Icon = Edit2Linear;
export const UserGroupIcon = PeopleLinear;
export const UserIcon = UserLinear;

