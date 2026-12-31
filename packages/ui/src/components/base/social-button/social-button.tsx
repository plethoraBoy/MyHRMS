import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { cx } from "@workspace/ui/utils/cx";
import { SOCIAL_COLOR_LOGOS } from "@workspace/ui/components/base/social-button/social-color-logos";
import { SOCIAL_PROVIDERS, type SocialProvider } from "@workspace/ui/components/base/social-button/social-providers";

/**
 * Sign-in button for a third-party provider - 24 built in, from Google and
 * Apple to Okta and Auth0, plus `custom` for anything else.
 *
 * The brand is named, not passed as artwork: `brand="google"` supplies the
 * logo, brand colour and accessible label together, so a stack of these cannot
 * drift out of sync.
 *
 *   <SocialButton brand="google" />                       Continue with Google
 *   <SocialButton brand="github" appearance="white" />    outlined, colour mark
 *   <SocialButton brand="apple" iconOnly />               square, logo only
 *   <SocialButton brand="figma" href="/auth/figma" />     renders an anchor
 *
 * Appearances: `colorful` (brand fill, white glyph), `black` (high-contrast
 * solid), `white` (outlined, showing the real multi-colour mark where one
 * exists). One rounding across all providers: a sign-in stack reads as a set,
 * and mixed corners would be noise.
 */

export type SocialBrand = SocialProvider | "custom";
export type SocialButtonSize = "medium" | "small";
export type SocialButtonAppearance = "colorful" | "black" | "white";

/** Everything a brand needs, for providers that are not built in. */
export interface SocialBrandConfig {
  icon: ReactNode;
  /** Used in the label and as the accessible name. Defaults to "SSO". */
  label?: string;
  /** Fill for `colorful`. Defaults to black. */
  color?: string;
}

interface SocialButtonBaseProps {
  brand: SocialBrand;
  /** Required when `brand="custom"`; ignored otherwise. */
  config?: SocialBrandConfig;
  size?: SocialButtonSize;
  appearance?: SocialButtonAppearance;
  /** Square button showing only the logo; the label becomes the aria-label. */
  iconOnly?: boolean;
  /** Drop the fixed width and fill the container. */
  fullWidth?: boolean;
  /** Defaults to "Continue with <Brand>". */
  children?: ReactNode;
  className?: string;
}

export interface SocialButtonProps
  extends SocialButtonBaseProps,
    Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "color"> {
  href?: never;
  ref?: Ref<HTMLButtonElement>;
}

export interface SocialButtonLinkProps
  extends SocialButtonBaseProps,
    Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "children" | "color"> {
  /** Renders an anchor instead of a button - OAuth starts are navigations. */
  href: string;
  ref?: Ref<HTMLAnchorElement>;
}

/** Brands drawn in near-black, repainted white in dark mode (their official
 *  treatment on dark backgrounds). Colourful marks are left as drawn. */
const DARK_INVERTED_BRANDS = new Set<SocialBrand>(["apple", "github", "x"]);

const base = [
  "inline-flex items-center justify-center gap-2 overflow-hidden whitespace-nowrap",
  "font-sans select-none cursor-pointer",
  "button-press-motion",
  "transition-[background-color,border-color,box-shadow,color,filter] duration-150 ease",
  "outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-border-focus-ring",
  "disabled:cursor-not-allowed disabled:opacity-60 aria-disabled:cursor-not-allowed aria-disabled:opacity-60",
].join(" ");

const sizeClass: Record<SocialButtonSize, string> = {
  medium: "h-9 w-full max-w-[300px] rounded-xl px-3 text-body-medium",
  small: "h-8 w-full max-w-[250px] rounded-lg px-2.5 text-body-medium",
};

const iconOnlySizeClass: Record<SocialButtonSize, string> = {
  medium: "size-9 rounded-xl px-0",
  small: "size-8 rounded-lg px-0",
};

const glyphClass: Record<SocialButtonSize, string> = {
  medium: "size-[18px] shrink-0",
  small: "size-4 shrink-0",
};

const appearanceClass: Record<SocialButtonAppearance, string> = {
  colorful: "text-white shadow-xs",
  black: "bg-neutral-950 text-white shadow-xs hover:bg-neutral-800 active:bg-neutral-900",
  white: [
    "bg-background-primary-default text-text-primary",
    "border border-border-button-default shadow-xs",
    "hover:bg-background-primary-hover hover:border-border-button-hover",
    "active:bg-background-primary-active active:border-border-button-active",
  ].join(" "),
};

export function SocialButton({ href, ...props }: SocialButtonProps | SocialButtonLinkProps) {
  const {
    brand,
    config,
    size = "medium",
    appearance = "colorful",
    iconOnly = false,
    fullWidth = false,
    children,
    className,
    ref,
    ...rest
  } = props as SocialButtonBaseProps & {
    ref?: Ref<HTMLButtonElement & HTMLAnchorElement>;
  } & Record<string, unknown>;

  const custom = brand === "custom";
  const meta = custom ? undefined : SOCIAL_PROVIDERS[brand as SocialProvider];
  const label = custom ? (config?.label ?? "SSO") : meta!.label;
  const fill = custom ? (config?.color ?? "#000000") : meta!.brand;

  // The outlined treatment is where the real multi-colour mark belongs. Not
  // every provider has one, so a missing mark falls back to the monochrome
  // glyph tinted with the brand colour.
  const colorLogo = appearance === "white" && !custom ? SOCIAL_COLOR_LOGOS[brand as SocialProvider] : undefined;

  const glyph = custom ? (
    <span className={cx(glyphClass[size], "inline-flex items-center justify-center")}>{config?.icon}</span>
  ) : colorLogo ? (
    <svg
      viewBox={colorLogo.viewBox}
      aria-hidden
      className={cx(glyphClass[size], DARK_INVERTED_BRANDS.has(brand) && "dark:[&_path]:fill-white")}
      // The mark carries its own fills. This is a build-time constant from this
      // repo, never caller- or user-supplied.
      dangerouslySetInnerHTML={{ __html: colorLogo.body }}
    />
  ) : (
    <svg
      viewBox={meta!.viewBox}
      aria-hidden
      className={glyphClass[size]}
      // On filled appearances the glyph rides the white label; outlined falls
      // back to the brand colour so it is not a grey smudge.
      style={appearance === "white" ? { color: meta!.brand } : undefined}
    >
      <path d={meta!.path} fill="currentColor" />
    </svg>
  );

  const content = (
    <>
      {glyph}
      {iconOnly ? null : <span className="truncate">{children ?? `Continue with ${label}`}</span>}
    </>
  );

  // A brand whose colour is a system token (Google) hands the fill to
  // `bg-button-primary`, so it is the primary button exactly. Every other brand
  // derives the same two-stop gradient from its own colour: a touch darker and
  // slightly more saturated, matching how the accent ramp steps.
  const systemFill = appearance === "colorful" && fill.startsWith("var(");

  const classes = cx(
    base,
    iconOnly ? iconOnlySizeClass[size] : sizeClass[size],
    appearanceClass[appearance],
    systemFill ? "bg-button-primary" : appearance === "colorful" && "hover:brightness-[1.06] active:brightness-95",
    fullWidth && !iconOnly && "w-full",
    className,
  );

  // The visible label names the brand; when hidden, the control needs that
  // name back or it announces as unlabelled.
  const accessibleName = iconOnly ? `Continue with ${label}` : undefined;

  const inlineStyle =
    appearance === "colorful" && !systemFill
      ? {
          backgroundImage: `linear-gradient(180deg, ${fill} 0%, oklch(from ${fill} calc(l - 0.04) calc(c + 0.01) h) 100%)`,
        }
      : undefined;

  if (href !== undefined) {
    return (
      <a
        ref={ref as Ref<HTMLAnchorElement>}
        href={href}
        aria-label={accessibleName}
        className={classes}
        style={inlineStyle}
        {...(rest as AnchorHTMLAttributes<HTMLAnchorElement>)}
      >
        {content}
      </a>
    );
  }

  return (
    <button
      ref={ref as Ref<HTMLButtonElement>}
      type="button"
      aria-label={accessibleName}
      className={classes}
      style={inlineStyle}
      {...(rest as ButtonHTMLAttributes<HTMLButtonElement>)}
    >
      {content}
    </button>
  );
}

export { SOCIAL_PROVIDERS, type SocialProvider };
