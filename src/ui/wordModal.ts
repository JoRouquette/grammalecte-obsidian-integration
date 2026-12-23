import { App, Modal, Notice, Setting } from "obsidian";
import { t } from "../i18n";
import { applyInvariable, carryForms, cleanForms, copiedSlots, invariableForms, invariableOptions, isWordType, proposeForms, regularForm, variedSlots, WORD_TYPES, type Forms, type FormSlot, type Invariable, type WordType } from "../dictionary/types";
import { engineBuildsWords } from "../engine/installer";
import type GrammalectePlugin from "../main";

/** Gives a type and its forms to words of the personal dictionary, one after the other. */
export class WordTypeModal extends Modal {
	private index = 0;
	private type: WordType | "" = "";
	private forms: Forms = {};
	private invariable: Invariable = { number: false, gender: false };
	/** Forms saved or typed, which a change of type keeps. */
	private kept: Forms = {};
	/** Slots typed in for the current word. */
	private readonly written = new Set<FormSlot>();
	/** Whether the file holds a type this version knows, which "No type" then takes off. */
	private typed = false;
	/** True from a click until the next word is drawn: the buttons still show the previous one. */
	private busy = true;
	/** Why a type would have no effect here, when it would not. */
	private warning = "";

	constructor(
		app: App,
		private readonly plugin: GrammalectePlugin,
		private readonly words: readonly string[],
	) {
		super(app);
	}

	onOpen(): void {
		void this.start().catch((error: unknown) => this.fail(error));
	}

	private async start(): Promise<void> {
		// Checked once: it reads and hashes every file of the engine.
		if (this.plugin.settings.provider !== "js") this.warning = t("wordModal.serverOnly");
		else this.warning = (await engineBuildsWords(this.plugin)) ? "" : t("wordModal.reinstall");
		await this.show();
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private fail(error: unknown): void {
		new Notice(`Grammalecte: ${error instanceof Error ? error.message : String(error)}`, 8000);
		this.close();
	}

	/** Reads the current word, then draws it. */
	private async show(): Promise<void> {
		const word = this.words[this.index];
		if (word === undefined) return this.close();
		const entry = (await this.plugin.dictionary.entries()).find((known) => known.word === word);
		this.type = isWordType(entry?.type) ? entry.type : "";
		this.typed = this.type !== "";
		this.forms = this.type ? cleanForms(this.type, entry?.forms) : {};
		this.kept = { ...this.forms };
		this.written.clear();
		this.invariable = this.type ? invariableForms(this.type, this.forms) : { number: false, gender: false };
		this.busy = false;
		this.draw(word);
	}

	private draw(word: string): void {
		const { contentEl } = this;
		contentEl.empty();
		new Setting(contentEl).setName(word).setHeading();
		if (this.words.length > 1) contentEl.createEl("p", { text: t("wordModal.progress", { index: this.index + 1, total: this.words.length }) });
		if (this.warning) contentEl.createEl("p", { text: this.warning });
		new Setting(contentEl).setName(t("wordModal.type")).addDropdown((dropdown) => {
			dropdown.addOption("", t("wordModal.none"));
			for (const type of WORD_TYPES) dropdown.addOption(type, t(`wordModal.types.${type}`));
			dropdown.setValue(this.type).onChange((value) => {
				const from = this.type;
				this.type = isWordType(value) ? value : "";
				// Only what was saved or typed moves on: a proposal is made again for the next type.
				if (this.type && from) this.kept = { ...this.kept, ...carryForms(from, this.type, cleanForms(from, this.kept)) };
				this.forms = this.type ? { ...proposeForms(word, this.type), ...cleanForms(this.type, this.kept) } : {};
				this.invariable = this.type ? this.invariableAfter(this.type) : { number: false, gender: false };
				this.draw(word);
			});
		});
		const options = this.type ? invariableOptions(this.type) : { number: false, gender: false };
		for (const what of ["number", "gender"] as const) {
			if (!options[what]) continue;
			new Setting(contentEl).setName(t(`wordModal.invariable.${what}`)).addToggle((toggle) =>
				toggle.setValue(this.invariable[what]).onChange((checked) => {
					this.invariable[what] = checked;
					if (!checked) this.vary(what);
					this.draw(word);
				}),
			);
		}
		for (const slot of this.type ? variedSlots(this.type, this.invariable) : []) {
			new Setting(contentEl).setName(t(`wordModal.slots.${slot}`)).addText((text) =>
				text.setValue(this.forms[slot] ?? "").onChange((value) => {
					this.forms[slot] = value;
					this.kept[slot] = value;
					this.written.add(slot);
				}),
			);
		}
		const actions = new Setting(contentEl);
		actions.addButton((button) =>
			button
				.setButtonText(t("wordModal.save"))
				.setCta()
				.onClick(() => void this.save(word).catch((error: unknown) => this.fail(error))),
		);
		if (this.words.length > 1) {
			actions.addButton((button) =>
				button.setButtonText(t("wordModal.skip")).onClick(() => {
					if (!this.busy) this.next();
				}),
			);
		}
		actions.addButton((button) => button.setButtonText(t("modal.cancel")).onClick(() => this.close()));
	}

	/** A box stays checked for the next type; the forms it arrives with can check the others. */
	private invariableAfter(type: WordType): Invariable {
		const shown = invariableForms(type, this.forms);
		return { number: this.invariable.number || shown.number, gender: this.invariable.gender || shown.gender };
	}

	/**
	 * Fills the slots an unchecked box gives back: what was saved or typed there comes back, unless
	 * it only repeats the form it copied; anything else follows the current forms.
	 */
	private vary(what: keyof Invariable): void {
		if (!this.type) return;
		for (const [varied, copied] of copiedSlots(this.type, what)) {
			const own = this.kept[varied];
			if (own !== undefined && (this.written.has(varied) || own !== this.forms[copied])) this.forms[varied] = own;
			else {
				const base = this.forms[varied === "fp" ? "fs" : copied];
				if (base) this.forms[varied] = regularForm(varied, base);
			}
		}
	}

	/** The forms to write: a hidden field copies the word itself when the one it copies was emptied. */
	private saved(word: string, type: WordType): Forms {
		const forms: Forms = { ...this.forms };
		for (const what of ["gender", "number"] as const) {
			if (!this.invariable[what]) continue;
			for (const [, base] of copiedSlots(type, what)) if (!forms[base]?.trim()) forms[base] = word;
		}
		return applyInvariable(type, forms, this.invariable);
	}

	private async save(word: string): Promise<void> {
		if (this.busy) return;
		// Nothing chosen for a word without a known type: what the file holds stays.
		if (!this.type && !this.typed) return this.next();
		this.busy = true;
		const qualification = this.type ? { type: this.type, forms: this.saved(word, this.type) } : null;
		if (!(await this.plugin.dictionary.qualify(word, qualification))) {
			this.busy = false;
			return;
		}
		this.plugin.dictionaryChanged();
		this.next();
	}

	private next(): void {
		this.busy = true;
		this.index += 1;
		void this.show().catch((error: unknown) => this.fail(error));
	}
}
