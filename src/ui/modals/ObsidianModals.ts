import { Modal, type App } from "obsidian";
import { mount, unmount } from "svelte";
import type {
  JishoPluginBridge,
  PromptModalPrefill,
  QuickCreatePrefill,
} from "../context";
import PromptGeneratorModal from "./PromptGeneratorModal.svelte";
import QuickCreateNoteModal from "./QuickCreateNoteModal.svelte";

export class JishoPromptObsidianModal extends Modal {
  private bridge: JishoPluginBridge;
  private prefill?: PromptModalPrefill;
  private component: Record<string, unknown> | null = null;

  constructor(app: App, bridge: JishoPluginBridge, prefill?: PromptModalPrefill) {
    super(app);
    this.bridge = bridge;
    this.prefill = prefill;
  }

  override onOpen(): void {
    this.modalEl.style.width = "min(780px, 94vw)";
    this.contentEl.empty();
    this.component = mount(PromptGeneratorModal, {
      target: this.contentEl,
      props: {
        bridge: this.bridge,
        prefill: this.prefill,
        onClose: () => this.close(),
      },
    });
  }

  override onClose(): void {
    if (this.component) {
      void unmount(this.component);
      this.component = null;
    }
    this.contentEl.empty();
  }
}

export class JishoQuickCreateObsidianModal extends Modal {
  private bridge: JishoPluginBridge;
  private prefill?: QuickCreatePrefill;
  private component: Record<string, unknown> | null = null;

  constructor(app: App, bridge: JishoPluginBridge, prefill?: QuickCreatePrefill) {
    super(app);
    this.bridge = bridge;
    this.prefill = prefill;
  }

  override onOpen(): void {
    this.modalEl.style.width = "min(620px, 94vw)";
    this.contentEl.empty();
    this.component = mount(QuickCreateNoteModal, {
      target: this.contentEl,
      props: {
        bridge: this.bridge,
        prefill: this.prefill,
        onClose: () => this.close(),
      },
    });
  }

  override onClose(): void {
    if (this.component) {
      void unmount(this.component);
      this.component = null;
    }
    this.contentEl.empty();
  }
}
