import * as React from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/Icon";
import { Textarea } from "@/components/ui/textarea";
import {
  closeOakWorkspace,
  getOakVoiceController,
  getOakWorkspace,
  installOakPresentationOwner,
  oakReturnFocus,
  requestOakWorkspace,
  startNewOakConversation,
  stopOakTurn,
  useOakWorkspace,
} from "@/lib/oakWorkspace";
import { getOakDocumentsController } from "@/lib/oakDocumentsWorkspace";
import { getOakFunnel } from "@/lib/oakFunnelClient";
import { wrapTab } from "@/lib/oakFocusWrap";
import { oakViewportNotice } from "@/lib/oakViewportSupport";
import { OakContactMenu } from "./OakContactMenu";
import type { OakConversation } from "./OakConversation";
import { clearOakTranscriptPosition } from "@/lib/oakTranscriptPosition";
import { OakAccountMenu } from "./OakAccountMenu";
import type { OakCitationLabels } from "@/lib/oakCitationLabels";
import { useOakWorkspaceSize } from "./useOakWorkspaceSize";
import { OakSprite, OakSpritesProvider, type OakActivitySpritePose, type OakSprites } from "./OakActivitySprite";
import { useOakLauncherViewport } from "@/lib/useOakCornerViewport";
import { Kbd } from "@/components/ui/kbd";
import { ToastProvider, ToastViewport, createToastManager } from "@/components/ui/toast";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { onOakToast } from "@/lib/oakToasts";

/**
 * Where focus lands when the workspace opens: the message box when it can be typed in, so typing starts a question.
 * The larger-window notice (body hidden and inert) and touch opens (no surprise keyboard) start on Close.
 */
export function oakWorkspaceInitialFocus(popup: HTMLElement | null, close: HTMLElement | null, { unsupported, touch }: { unsupported: boolean; touch: boolean }) {
  if (unsupported || touch) return close;
  const composer = popup?.querySelector<HTMLTextAreaElement>("#oak-composer-input:not(:disabled)");
  return composer && !composer.closest("[inert], [hidden]") ? composer : close;
}

/** Recover a persisted modal's focus after a route swap, without changing reading scroll. */
export function restoreOakWorkspaceFocus(popup: HTMLDivElement | null, preferred: HTMLElement | null, fallback: HTMLElement | null) {
  if (getOakWorkspace().presentation !== "human-agent" || !popup?.isConnected || popup.inert || popup.hidden) return false;
  const document = popup.ownerDocument;
  if (document.activeElement?.isConnected && popup.contains(document.activeElement)) return true;
  for (const target of [preferred, fallback, popup]) {
    if (!target?.isConnected || !popup.contains(target) || target.closest("[inert], [hidden], [aria-hidden='true']") ||
      target.matches(":disabled") || !target.getClientRects().length || document.defaultView?.getComputedStyle(target).visibility === "hidden") continue;
    target.focus({ preventScroll: true });
    if (popup.contains(document.activeElement)) return true;
  }
  return false;
}

/** Retained owners keep their ordinary cancellation controls outside the hidden intake. */
export function OakViewportWorkControls({ modelPending }: { modelPending: boolean }) {
  const documents = getOakDocumentsController();
  const documentState = React.useSyncExternalStore(documents.subscribe, documents.snapshot, documents.snapshot);
  const voice = getOakVoiceController();
  const voiceState = React.useSyncExternalStore(voice.subscribe, voice.getSnapshot, voice.getSnapshot);
  const voiceActive = ["permission", "recording", "stopping", "transcribing", "clip-ready"].includes(voiceState.phase);
  if (!modelPending && !documentState.pending && !voiceActive) return null;
  return <div className="oak-role-entry">
    {modelPending ? <Button type="button" variant="secondary" size="sm" onClick={() => stopOakTurn()}><Icon name="stop" />Stop</Button> : null}
    {documentState.pending ? <Button type="button" variant="ghost" size="sm" onClick={() => documents.cancel()}><Icon name="stop" />Stop preparation</Button> : null}
    {voiceState.phase === "recording" ? <Button type="button" variant="secondary" size="sm" onClick={voice.stop}><Icon name="pause" />Stop recording</Button> : null}
    {voiceActive ? <Button type="button" variant="ghost" size="sm" onClick={voice.cancel}>Cancel voice input</Button> : null}
  </div>;
}

const noSprites: OakSprites = {};
const oakToastManager = createToastManager();
onOakToast(toast => oakToastManager.add(toast));

type OakConversationLoad = { readonly view: typeof OakConversation | null; readonly failed: boolean };
let conversationLoad: OakConversationLoad = { view: null, failed: false };
let conversationImport: Promise<void> | null = null;
const conversationListeners = new Set<() => void>();
function settleConversation(next: OakConversationLoad) {
  conversationLoad = next;
  for (const listener of conversationListeners) listener();
}

/** Ticket 367: the conversation is its own chunk. One import at a time; a failed one is forgotten so the next open retries. */
export function loadOakConversation() {
  if (conversationLoad.view) return Promise.resolve();
  if (!conversationImport) {
    if (conversationLoad.failed) settleConversation({ view: null, failed: false });
    conversationImport = import("./OakConversation").then(
      module => settleConversation({ view: module.OakConversation, failed: false }),
      () => { conversationImport = null; settleConversation({ view: null, failed: true }); },
    );
  }
  return conversationImport;
}

function subscribeConversation(listener: () => void) {
  conversationListeners.add(listener);
  return () => { conversationListeners.delete(listener); };
}
const readConversation = () => conversationLoad;

/** Warm the chunk after load in an idle slot, so a first open rarely waits. */
function useIdleConversationPreload(enabled: boolean) {
  React.useEffect(() => {
    if (!enabled) return;
    let idle = 0;
    const arm = () => {
      if (typeof window.requestIdleCallback === "function") idle = window.requestIdleCallback(() => { void loadOakConversation(); }, { timeout: 2000 });
      else void loadOakConversation();
    };
    if (document.readyState === "complete") arm();
    else window.addEventListener("load", arm, { once: true });
    return () => {
      window.removeEventListener("load", arm);
      if (idle && typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(idle);
    };
  }, [enabled]);
}

const ghostPageTitle = () => (typeof document === "undefined" ? "" : document.title.split(/\s[|\u00b7\u2013\u2014-]\s/)[0]?.trim()) || "This page";

/** Until the conversation lands: an empty reading pane and the message box frame at its real size, page context row included (367, Intercom pick). */
function OakConversationGhost({ page }: { page: { off: boolean } | null }) {
  return <>
    <div className="oak-workspace__reading" data-panel-open="false" />
    <div className="oak-composer" data-oak-conversation-ghost="" aria-hidden="true" inert>
      <div className="oak-composer__surface">
        {page ? <div className="oak-composer__page">
          {page.off ? <Button type="button" variant="ghost" size="sm" tabIndex={-1}><Icon name="globe" size={14} /><span>Add this page back</span></Button>
          : <span className="oak-quote-chip oak-page-chip" data-removable="" data-kind="page">
            <Icon name="globe" size={14} />
            <span className="oak-quote-chip__text">{ghostPageTitle()}</span>
            <Button type="button" variant="ghost" size="icon" tabIndex={-1} aria-label={`Remove page context, ${ghostPageTitle()}`}><Icon name="cancel" size={14} /></Button>
          </span>}
        </div> : null}
        <div className="oak-composer__field">
          <Textarea variant="bare" rows={1} tabIndex={-1} readOnly placeholder="Ask about Steve's work" />
        </div>
        <div className="oak-composer__actions">
          <Button type="button" variant="ghost" size="icon" aria-label="Attach documents" tabIndex={-1}><Icon name="attachment" /></Button>
          <Button type="button" variant="ghost" size="icon" aria-label="Tools" tabIndex={-1}><Icon name="tools" /></Button>
          <Button type="button" variant="ghost" size="icon" aria-label="Dictate a message" tabIndex={-1}><Icon name="microphone" /></Button>
          <Button type="button" size="icon" aria-label="Send message" tabIndex={-1} disabled><Icon name="send" size={16} /></Button>
        </div>
      </div>
    </div>
  </>;
}

function OakConversationFailed() {
  return <div className="oak-workspace__reading" data-panel-open="false">
    <div className="oak-workspace__status" role="status">
      <Icon name="alert" />The Oak AI Agent did not load.
      <Button type="button" variant="secondary" size="sm" onClick={() => location.reload()}><Icon name="retry" />Reload page</Button>
    </div>
  </div>;
}

export function OakWorkspace({ citationLabels, activitySprites = noSprites }: {
  citationLabels?: OakCitationLabels; activitySprites?: OakSprites;
}) {
  const state = useOakWorkspace();
  const launcherViewport = useOakLauncherViewport();
  const popup = React.useRef<HTMLDivElement | null>(null);
  const viewportNoticeId = React.useId();
  const retainedFocus = React.useRef<HTMLElement | null>(null);
  const close = React.useRef<HTMLButtonElement | null>(null);
  const safeArea = React.useRef<HTMLDivElement | null>(null);
  const portalHost = React.useRef<HTMLDivElement | null>(null);
  const lastFocused = React.useRef<HTMLElement | null>(null);
  const conversation = React.useSyncExternalStore(subscribeConversation, readConversation, readConversation);
  const Conversation = conversation.view;
  const [contactOpen, setContactOpen] = React.useState(false);
  const [toolsOpen, setToolsOpen] = React.useState(false);
  const [accountOpen, setAccountOpen] = React.useState(false);
  // The message box takes initial focus when it can be typed in, so typing starts a question; otherwise Close does, and its hint opens on hover, not focus.
  const [closeHint, setCloseHint] = React.useState(false);
  const [conversationResetVersion, setConversationResetVersion] = React.useState(0);
  const open = state.presentation === "human-agent";
  const unsupported = !state.viewportSupported;
  useIdleConversationPreload(state.agentEligible);
  React.useEffect(() => { if (open) void loadOakConversation(); }, [open]);
  // A slow first open put focus on Close; once the message box lands, it takes focus as it would have on open. Base UI
  // reports no open type without a DialogTrigger, so this open is never a touch open.
  React.useLayoutEffect(() => {
    if (!open || !Conversation || document.activeElement !== close.current) return;
    const target = oakWorkspaceInitialFocus(popup.current, close.current, { unsupported, touch: false });
    if (target && target !== close.current) target.focus({ preventScroll: true });
  }, [Conversation]);
  // P07-G2: anonymous funnel steps, one id per tab. Each fires once per tab or per turn.
  React.useEffect(() => { if (open) getOakFunnel().open(); }, [open]);
  React.useEffect(() => { if (contactOpen) getOakFunnel().contact(); }, [contactOpen]);
  React.useEffect(() => { getOakFunnel().observe(state.messages); }, [state.messages]);
  const viewportSizing = useOakWorkspaceSize(open, safeArea);
  const sizing = unsupported ? {
    ...viewportSizing,
    fullScreen: false,
    frame: { top: viewportSizing.bounds.top, left: "auto" as const, right: viewportSizing.bounds.right },
    size: { width: Math.min(viewportSizing.size.width, viewportSizing.bounds.availableWidth), height: viewportSizing.bounds.maxHeight },
  } : viewportSizing;
  // Oak, live: on open the window fades in and its header, content and message box rise in on a short stagger. The mark
  // lasts just past the last delay plus a page beat, so a panel opened later never replays it.
  const [entering, setEntering] = React.useState(false);
  // Review v6: Full opens from the launcher. The window grows out of the button it was opened from (or the bottom centre
  // when opened another way), a glow blooms and fades, then the parts rise in. The mark outlasts the last delay.
  const openOrigin = React.useRef<{ x: number; y: number } | null>(null);
  React.useEffect(() => {
    if (!open) { setEntering(false); openOrigin.current = null; return; }
    setEntering(true);
    const timer = setTimeout(() => { setEntering(false); openOrigin.current = null; }, 1100);
    return () => clearTimeout(timer);
  }, [open]);
  React.useEffect(installOakPresentationOwner, []);
  React.useEffect(() => {
    const recoverFocus = () => restoreOakWorkspaceFocus(popup.current, lastFocused.current, close.current);
    document.addEventListener("astro:after-swap", recoverFocus);
    document.addEventListener("astro:page-load", recoverFocus);
    return () => {
      document.removeEventListener("astro:after-swap", recoverFocus);
      document.removeEventListener("astro:page-load", recoverFocus);
    };
  }, []);
  React.useEffect(() => {
    if (!open) { setContactOpen(false); setToolsOpen(false); lastFocused.current = null; }
  }, [open]);
  React.useLayoutEffect(() => {
    if (!open) { retainedFocus.current = null; return; }
    if (unsupported) {
      const active = document.activeElement;
      const previous = lastFocused.current;
      if (previous?.closest(".oak-workspace__body")) retainedFocus.current = previous;
      setToolsOpen(false);
      if (active instanceof HTMLElement && active.closest(".oak-workspace__body"))
        close.current?.focus({ preventScroll: true });
    } else if (retainedFocus.current) {
      const target = retainedFocus.current;
      // Restore the retained intake only if the visitor has not moved to Contact.
      if (document.activeElement === close.current && target.isConnected &&
          !target.closest("[inert], [hidden], [aria-hidden='true']") && !target.matches(":disabled") && target.getClientRects().length)
        target.focus({ preventScroll: true });
      else restoreOakWorkspaceFocus(popup.current, target, close.current);
      retainedFocus.current = null;
    }
  }, [open, unsupported]);
  return (
    <OakSpritesProvider value={activitySprites}><ToastProvider toastManager={oakToastManager} limit={2}>
    {/* One hint delay for the whole workspace: hover an icon and its name shows almost at once, then moves with the pointer. */}
    <TooltipProvider delay={200} closeDelay={60}>
      <div ref={safeArea} className="oak-workspace__safe-area" hidden aria-hidden="true" />
      {/* Keep the portal inside the island Astro persists when it swaps the body. */}
      <div ref={portalHost} data-oak-workspace-portal-host />
      {state.agentEligible && !state.overlayActive && state.presentation === "human-browse" ? (
        <div className="oak-workspace-launcher" style={launcherViewport?.style} data-oak-launcher-compact={launcherViewport?.compact ? "true" : undefined}>
          {state.viewportNotice ? <p id={viewportNoticeId} className="oak-workspace__viewport-notice oak-workspace__viewport-notice--entry" role="status">{oakViewportNotice}</p> : null}
          <Button
            id="oak-agent-launcher"
            aria-describedby={state.viewportNotice ? viewportNoticeId : undefined}
            size="sm"
            variant="secondary"
            data-oak-workspace-launcher
            onPointerEnter={() => { void loadOakConversation(); }}
            onFocus={() => { void loadOakConversation(); }}
            onClick={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              openOrigin.current = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
              requestOakWorkspace(event.currentTarget);
            }}
          >
            {/* The mascot above is Oak; the launcher says "talk to an AI" with one icon. */}
            <Icon name="aiChat" className="oak-workspace-launcher__icon" />
            <span>Oak AI Agent</span>
          </Button>
        </div>
      ) : null}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) closeOakWorkspace();
        }}
      >
          <DialogContent
            ref={popup}
            open={open}
            variant={sizing.fullScreen ? "window" : "panel"}
            container={portalHost}
            portalClassName="oak-workspace__layer"
            backdropClassName="oak-workspace__backdrop"
            className="oak-workspace"
            style={{ top: sizing.frame.top, left: sizing.frame.left, right: sizing.frame.right, width: sizing.size.width, height: sizing.size.height,
              ["--oak-open-x" as string]: `${openOrigin.current?.x ?? sizing.size.width / 2}px`,
              ["--oak-open-y" as string]: `${openOrigin.current?.y ?? sizing.size.height - 48}px` }}
            data-unsupported={unsupported ? "true" : undefined}
            data-inline-controls={!unsupported && sizing.inlineControls ? "true" : "false"}
            data-expanded="true"
            data-full-screen={sizing.fullScreen ? "true" : "false"}
            data-entering={entering ? "" : undefined}
            data-compact={sizing.size.height < 560 ? "true" : "false"}
            data-short-viewport={sizing.bounds.maxHeight < 560 ? "true" : "false"}
            initialFocus={(openType) => oakWorkspaceInitialFocus(popup.current, close.current, { unsupported, touch: openType === "touch" })}
            finalFocus={oakReturnFocus}
            inert={!open}
            onFocusCapture={event => {
              if (event.target instanceof HTMLElement && event.currentTarget.contains(event.target)) lastFocused.current = event.target;
            }}
            onKeyDown={event => wrapTab(event, event.currentTarget)}
            onKeyDownCapture={(event) => {
              if (event.key === "Escape" && (contactOpen || toolsOpen || accountOpen)) {
                event.preventDefault();
                event.stopPropagation();
                const target = contactOpen ? "[data-oak-contact-trigger]"
                  : accountOpen ? "[data-oak-account-trigger]" : "[data-oak-tools-trigger]";
                setContactOpen(false); setToolsOpen(false); setAccountOpen(false);
                popup.current
                  ?.querySelector<HTMLElement>(target)
                  ?.focus({ preventScroll: true });
              }
            }}
          >
            {entering ? <span className="oak-workspace__bloom" aria-hidden="true" /> : null}
            <header className="oak-workspace__header">
              <div className="oak-workspace__heading">
                <DialogTitle>Oak AI Agent</DialogTitle>
                <DialogDescription>
                  <span className="sr-only">Ask me about Steve's public work.</span>
                </DialogDescription>
              </div>
              <div className="oak-workspace__header-actions">
                <OakContactMenu
                  container={popup}
                  open={contactOpen}
                  onOpenChange={next => { setContactOpen(next); if (next) { setToolsOpen(false); setAccountOpen(false); } }}
                />
                {/* Review v6: starting over is a visible header action. */}
                {!unsupported ? <Tooltip>
                  <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="New conversation" onClick={() => {
                    clearOakTranscriptPosition();
                    startNewOakConversation();
                    setConversationResetVersion(version => version + 1);
                  }} />}>
                    <Icon name="newChat" />
                  </TooltipTrigger>
                  <TooltipContent>New conversation</TooltipContent>
                </Tooltip> : null}
                {/* R11: who you are, saved chats, answers, privacy and sign-in live in one menu: a gear for a guest, an initial once signed in. */}
                {!unsupported ? <OakAccountMenu
                  container={popup}
                  open={accountOpen}
                  onOpenChange={next => { setAccountOpen(next); if (next) { setContactOpen(false); setToolsOpen(false); } }}
                /> : null}
                {/* The hint advertises Esc, so Escape while it shows closes the workspace instead of only the hint. */}
                <Tooltip open={closeHint} onOpenChange={(next, details) => {
                  setCloseHint(next && details.reason !== "trigger-focus");
                  if (details.reason === "escape-key") closeOakWorkspace();
                }}>
                  <TooltipTrigger render={<DialogClose ref={close} aria-label="Close" aria-keyshortcuts="Escape" render={<Button variant="ghost" size="icon" />} />}>
                    <Icon name="cancel" />
                  </TooltipTrigger>
                  <TooltipContent>Close<Kbd>Esc</Kbd></TooltipContent>
                </Tooltip>
              </div>
            </header>
            {unsupported ? <section className="oak-workspace__viewport-notice" aria-label="Window size">
              {/* Centered like the welcome: Oak with the bigger screen, a short title and the one line. The conversation waits behind it. */}
              <OakSprite pose="larger-window" size="hero" />
              <h3 className="oak-workspace__viewport-title">A little more room, please</h3>
              <p role="status">{oakViewportNotice}</p>
              <p className="oak-workspace__viewport-detail">Your conversation stays here and comes back when the window is larger.</p>
              <OakViewportWorkControls modelPending={state.pending} />
            </section> : null}
            <div className="oak-workspace__body" hidden={unsupported} inert={unsupported}>
              {Conversation ? <Conversation
                state={state}
                conversationResetVersion={conversationResetVersion}
                citationLabels={citationLabels}
                onContact={() => { setToolsOpen(false); setAccountOpen(false); setContactOpen(true); }}
                menuContainer={popup}
                toolsOpen={toolsOpen}
                onToolsOpenChange={next => { setToolsOpen(next); if (next) { setContactOpen(false); setAccountOpen(false); } }}
                geometryKey={sizing.geometryKey}
              /> : conversation.failed ? <OakConversationFailed /> : <OakConversationGhost page={state.sourceIds.length > 0 && !state.roleDraft ? { off: Boolean(state.pageContextOff) } : null} />}
            </div>
            <ToastViewport media={data => activitySprites[data.pose as OakActivitySpritePose] ? <OakSprite pose={data.pose as OakActivitySpritePose} size="badge" /> : null} />
          </DialogContent>
      </Dialog>
    </TooltipProvider>
    </ToastProvider></OakSpritesProvider>
  );
}
