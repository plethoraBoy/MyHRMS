"use client";

import type { FormEvent, ReactNode } from "react";
import { useState } from "react";
import { RiMailCheckLine } from "@remixicon/react";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Checkbox } from "@workspace/ui/components/base/checkbox/checkbox";
import { Divider } from "@workspace/ui/components/base/divider/divider";
import { Input, type InputProps } from "@workspace/ui/components/base/input/input";
import { InputOtp } from "@workspace/ui/components/base/input-otp/input-otp";
import { LinkButton } from "@workspace/ui/components/base/buttons/link-button";
import { SocialButton } from "@workspace/ui/components/base/social-button/social-button";
import { SOCIAL_PROVIDERS, type SocialProvider } from "@workspace/ui/components/base/social-button/social-providers";
import { useTemplateCopy } from "@workspace/ui/components/foundations/template-copy/template-copy";
import { cx } from "@workspace/ui/utils/cx";

// The carousel lives beside the card but is only pulled in through the
// `media` slot, so re-export it here: a caller that wants the split layout
// gets the artwork component from the same import.
export {
  AuthMediaCarousel,
  type AuthMediaSlide,
} from "@workspace/ui/components/application/auth/auth-media-carousel";

/**
 * The account-entry card: sign in, sign up, or the one-time-code step that
 * follows either.
 *
 * Provider buttons can be arranged three ways from one `providers` list:
 * `stacked` names each provider on a full-width row, `inline` keeps icon-only
 * squares side by side for tight panels, and `grid` spreads icon-only buttons
 * over equal columns. They always sit below the email form, never above it.
 *
 * Passing `media` turns the card into a two-column split with artwork on the
 * right; it collapses to the form alone below `md` instead of stacking a tall
 * image on top of the fields. `logo` puts a mark above the title.
 *
 * `mode="verify"` replaces the email and password fields with OTP boxes,
 * swaps the footer link for a resend action, and hides the providers: the
 * visitor has already chosen how they sign in.
 *
 * The form is uncontrolled and `onSubmit`-based on purpose. This card is the
 * shell around whatever auth library the host app uses, not an opinion about
 * it; pass `onSubmit` and `onProvider`, or replace the CTA with your own.
 */

export type AuthLayout = "stacked" | "inline" | "grid";
export type AuthMode = "signin" | "signup" | "verify";

export interface AuthCardProps {
  /**
   * `signin` (default), `signup`, or `verify` for the one-time-code step.
   * `verify` swaps the email fields for OTP boxes and drops the providers:
   * the visitor has already chosen how they are signing in.
   */
  mode?: AuthMode;
  /** `verify` only: the address the code went to, shown in the description. */
  email?: string;
  /** `verify` only: how many digits. Defaults to 6. */
  codeLength?: number;
  /** `verify` only: fires once the last box is filled. */
  onComplete?: (code: string) => void;
  /**
   * `verify` only: the code, controlled, with `onCodeChange`. Lets the host
   * clear the boxes after a wrong code. Without it the card keeps its own.
   */
  code?: string;
  /** `verify` only: every change to the code, typed, pasted or autofilled. */
  onCodeChange?: (code: string) => void;
  /** `verify` only: marks the boxes as wrong, e.g. after the server turned the code down. */
  codeInvalid?: boolean;
  /** `verify` only: the resend action. */
  onResend?: () => void;
  /** How the provider buttons are arranged. Defaults to `stacked`. */
  layout?: AuthLayout;
  providers?: SocialProvider[];
  title?: ReactNode;
  description?: ReactNode;
  /**
   * Artwork for the right half. Passing it turns the card into the split
   * layout: form on the left, media on the right, which drops to the form
   * alone below `md` rather than stacking a tall image above the fields.
   */
  media?: ReactNode;
  /**
   * Mark above the title - a wordmark, an app icon, anything. Deliberately a
   * node rather than a src, so the card stays brand-agnostic and an installed
   * copy carries no artwork of its own.
   */
  logo?: ReactNode;
  /** Centre the heading, as the split layout usually wants. */
  centered?: boolean;
  /** Sign-up only: adds a stacked confirm-password field. */
  confirmPassword?: boolean;
  /** Small print under the card, outside its border. */
  footnote?: ReactNode;
  /**
   * Sign-up only, without `footnote`: the terms line under the button, inside
   * the card, in place of the default sentence (for example with links to
   * your own terms and privacy pages).
   */
  terms?: ReactNode;
  /**
   * Right under the submit button, inside the form: the error or notice from
   * the last try, where the eye already is after pressing the button.
   */
  status?: ReactNode;
  /**
   * `signin` and `signup`: right above the submit button, inside the form, so
   * it also sits above the provider buttons. For an opt-in checkbox, say,
   * whose choice should hold for every way in: control it yourself, since
   * the provider buttons are not part of the form.
   */
  beforeSubmit?: ReactNode;
  /** Fires with the form's own FormData; wire it to your auth library. */
  onSubmit?: (data: FormData) => void;
  onProvider?: (provider: SocialProvider) => void;
  /** Footer link target, e.g. to the opposite mode. */
  switchHref?: string;
  /** `signin` only: where "Forgot password?" goes. Defaults to `#`. */
  forgotHref?: string;
  /**
   * `signin` only: makes "Forgot password?" a button that calls this instead
   * of a link, for a reset step shown in place.
   */
  onForgot?: () => void;
  /**
   * Extra props for the email field, applied over the card's own: an
   * `errorMessage` to say what is wrong when the browser rejects it.
   */
  emailProps?: Partial<InputProps>;
  /**
   * Extra props for the password field, applied over the card's own: your
   * auth library's `minLength`, `autoComplete`, an `errorMessage`.
   */
  passwordProps?: Partial<InputProps>;
  /**
   * `signin` only: a form name for the Remember me checkbox, so its state
   * arrives in `onSubmit`'s FormData ("on" when ticked). Unnamed by default.
   */
  rememberName?: string;
  /**
   * `verify` only: a form name for the code, so the digits typed so far
   * arrive in `onSubmit`'s FormData when the button is pressed.
   */
  codeName?: string;
  /**
   * `signup` only: show the Full name field. Defaults to `true`; pass `false`
   * when your app asks for the name later, or not at all.
   */
  nameField?: boolean;
  /**
   * Heading level for the card title. Defaults to `1`, because on a real
   * sign-in screen the card *is* the page. Drop it to `2`+ wherever the card
   * is embedded as a preview inside a page that already has an `<h1>` - two
   * `<h1>`s in one document flattens the outline for screen readers and for
   * anything reading the page as a document.
   */
  headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
  className?: string;
}

const MODE_COPY = {
  signin: {
    title: "Welcome back",
    description: "Sign in to pick up where you left off.",
    cta: "Sign in",
    switchLead: "New here?",
    switchAction: "Create an account",
  },
  signup: {
    title: "Create your account",
    description: "Set up your workspace in a couple of minutes.",
    cta: "Create account",
    switchLead: "Already have an account?",
    switchAction: "Sign in",
  },
  verify: {
    title: "Check your inbox",
    description: "Enter the code we sent to finish signing in.",
    cta: "Verify and continue",
    switchLead: "Code not arriving?",
    switchAction: "Send a new one",
  },
} as const;

const DEFAULT_TERMS = "By creating an account you agree to our Terms of Service and Privacy Policy.";

interface ProviderRowProps {
  layout: AuthLayout;
  providers: SocialProvider[];
  onProvider?: (provider: SocialProvider) => void;
}

/** One provider list, three arrangements; icon-only rows get their name back
 *  through `aria-label`, since the visible label is gone. */
function ProviderRow({ layout, providers, onProvider }: ProviderRowProps) {
  return (
    <div
      className={cx(
        layout === "stacked" && "flex flex-col gap-2.5",
        // Wraps instead of scrolling: a long provider list on a narrow card
        // should fall to a second row rather than clip.
        layout === "inline" && "flex flex-wrap justify-center gap-2",
        // Equal columns sharing the full width, so a small set reads as one
        // row of controls rather than loose squares.
        layout === "grid" && "grid grid-flow-col auto-cols-fr gap-2.5",
      )}
    >
      {providers.map((provider) => {
        const label = SOCIAL_PROVIDERS[provider].label;
        const iconOnly = layout !== "stacked";
        return (
          <SocialButton
            key={provider}
            brand={provider}
            appearance="white"
            iconOnly={iconOnly}
            fullWidth={layout === "stacked"}
            // `iconOnly` fixes a square width; the grid needs it to stretch,
            // and `className` is last into `cx` so it wins.
            className={layout === "grid" ? "w-full" : undefined}
            aria-label={iconOnly ? `Continue with ${label}` : undefined}
            onClick={() => onProvider?.(provider)}
          >
            {`Continue with ${label}`}
          </SocialButton>
        );
      })}
    </div>
  );
}

export function AuthCard({
  mode = "signin",
  email,
  codeLength = 6,
  onComplete,
  code: codeProp,
  onCodeChange,
  codeInvalid = false,
  onResend,
  layout = "stacked",
  providers = ["google", "apple", "github"],
  title,
  description,
  media,
  logo,
  centered = false,
  confirmPassword = false,
  footnote,
  terms,
  status,
  beforeSubmit,
  onSubmit,
  onProvider,
  switchHref = "#",
  forgotHref = "#",
  onForgot,
  emailProps,
  passwordProps,
  rememberName,
  codeName,
  nameField = true,
  headingLevel = 1,
  className,
}: AuthCardProps) {
  const localize = useTemplateCopy();
  const Heading = `h${headingLevel}` as const;
  const [remember, setRemember] = useState(true);
  const [ownCode, setOwnCode] = useState("");
  const code = codeProp ?? ownCode;
  const setCode = (next: string) => {
    if (codeProp === undefined) setOwnCode(next);
    onCodeChange?.(next);
  };

  const copy = MODE_COPY[mode];
  const isSignup = mode === "signup";
  const isVerify = mode === "verify";
  const centerContent = centered;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmit?.(new FormData(event.currentTarget));
  };

  // The code step carries a mark by default: a single-purpose screen needs
  // one thing that says at a glance which step it is. It stays left-aligned
  // like the other modes so it reads as the same family as the sign-in card
  // that preceded it, not as a different screen.
  const mark =
    logo ??
    (isVerify ? <RiMailCheckLine className="size-8 text-foreground-icon-primary" aria-hidden /> : null);

  const body = (
    <>
      {mark ? (
        <div className={cx("mb-5 flex", centerContent ? "justify-center" : "justify-start")}>{mark}</div>
      ) : null}

      <div className={cx("flex flex-col gap-1.5", centerContent && "text-center")}>
        <Heading className="text-title-2-medium text-text-primary">{title ?? copy.title}</Heading>
        <p className="text-body-regular text-text-secondary">
          {description ??
            (isVerify && email ? (
              <>
                Enter the code we sent to{" "}
                {/* `break-all` on an inline-block span keeps the address from
                    pushing the sentence sideways; it wraps inside itself
                    instead, and never breaks the rest of the line at a
                    hyphen that is not there. */}
                <span className="inline-block max-w-full break-all text-body-medium text-text-primary">{email}</span>{" "}
                to finish signing in.
              </>
            ) : (
              copy.description
            ))}
        </p>
      </div>

      <form onSubmit={submit} className="mt-6 flex flex-col gap-4">
        {isVerify ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-body-medium text-text-secondary">Verification code</span>
            <InputOtp
              value={code}
              onChange={setCode}
              onComplete={onComplete}
              length={codeLength}
              groupEvery={codeLength % 2 === 0 ? codeLength / 2 : undefined}
              aria-label="Verification code"
              isInvalid={codeInvalid}
              className="justify-start"
            />
            {codeName ? <input type="hidden" name={codeName} value={code} /> : null}
          </div>
        ) : null}

        {isSignup && !confirmPassword && nameField ? (
          <Input name="name" label="Full name" placeholder="Ada Lovelace" isRequired />
        ) : null}

        {isVerify ? null : (
          <Input
            name="email"
            type="email"
            label="Email"
            placeholder="you@company.com"
            autoComplete="email"
            hint={isSignup ? "We use this to contact you, and never share it." : undefined}
            isRequired
            {...emailProps}
          />
        )}

        {isVerify ? null : isSignup && confirmPassword ? (
          // Stacked and full width: a password pair is easier to fill that
          // way than in two half-width columns, and it keeps one rhythm.
          <>
            <Input
              name="password"
              type="password"
              label="Password"
              placeholder="At least 8 characters"
              autoComplete="new-password"
              isRequired
              {...passwordProps}
            />
            <Input
              name="confirmPassword"
              type="password"
              label="Confirm password"
              placeholder="Repeat your password"
              autoComplete="new-password"
              isRequired
            />
          </>
        ) : (
          <Input
            name="password"
            type="password"
            label="Password"
            placeholder={isSignup ? "At least 8 characters" : "Enter your password"}
            autoComplete={isSignup ? "new-password" : "current-password"}
            isRequired
            {...passwordProps}
          />
        )}

        {isSignup || isVerify ? null : (
          <div className="flex items-center justify-between gap-3">
            <Checkbox size="sm" name={rememberName} isSelected={remember} onChange={setRemember}>
              Remember me
            </Checkbox>
            {onForgot ? (
              <LinkButton onClick={onForgot}>Forgot password?</LinkButton>
            ) : (
              <LinkButton href={forgotHref}>Forgot password?</LinkButton>
            )}
          </div>
        )}

        {isVerify ? null : beforeSubmit}

        {status ? (
          <div className="flex flex-col gap-2">
            <Button type="submit" className="w-full">
              {copy.cta}
            </Button>
            {status}
          </div>
        ) : (
          <Button type="submit" className="w-full">
            {copy.cta}
          </Button>
        )}

        {/* The split layout carries its terms line under the card instead,
            through `footnote`, so it does not crowd the CTA. */}
        {isSignup && !footnote ? (
          <p className="text-caption-1-regular text-text-tertiary">{terms ?? DEFAULT_TERMS}</p>
        ) : null}
      </form>

      {/* Providers always follow the form, in every layout: the email fields
          are the path this card is built around, and a bank of provider
          buttons above them buries the thing people came to fill in. The
          code step shows none - the visitor has already picked a method. */}
      {!isVerify && providers.length > 0 ? (
        <>
          <div className="my-5">
            <Divider>or continue with</Divider>
          </div>
          <ProviderRow layout={layout} providers={providers} onProvider={onProvider} />
        </>
      ) : null}

      {/* Resend is an action, not a destination, so the code step's footer is
          a button: LinkButton renders one when it gets no href. */}
      <p className="mt-6 text-center text-body-regular text-text-secondary">
        {copy.switchLead}{" "}
        {isVerify ? (
          <LinkButton onClick={onResend}>{copy.switchAction}</LinkButton>
        ) : (
          <LinkButton href={switchHref}>{copy.switchAction}</LinkButton>
        )}
      </p>
    </>
  );

  // Split layout: form left, artwork right. The media half is hidden rather
  // than stacked below `md` - a tall image above the fields only pushes the
  // form off a phone screen.
  const card = media ? (
    <div
      className={cx(
        "grid w-full max-w-[880px] overflow-hidden rounded-3xl border border-border-button-default bg-background-primary-default shadow-card md:grid-cols-2",
        className,
      )}
    >
      <div className="flex flex-col p-6 sm:p-8">{body}</div>
      <div className="relative hidden bg-background-secondary-default md:block">{media}</div>
    </div>
  ) : (
    <div
      className={cx(
        "flex w-full max-w-[400px] flex-col rounded-3xl border border-border-button-default bg-background-primary-default p-6 shadow-card sm:p-8",
        className,
      )}
    >
      {body}
    </div>
  );

  if (!footnote) return localize(card);

  return localize(
    <div className="flex w-full flex-col items-center gap-4">
      {card}
      <p className="max-w-[520px] text-center text-caption-1-regular text-text-tertiary">{footnote}</p>
    </div>,
  );
}
