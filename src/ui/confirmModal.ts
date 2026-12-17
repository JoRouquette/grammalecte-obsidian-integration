import { App, Modal, Setting } from "obsidian";
import { t } from "../i18n";

/** Lists what a bulk fix is about to change and waits for the user to agree. */
export class ConfirmBulkFixModal extends Modal {
	constructor(
		app: App,
		private readonly title: string,
		private readonly lines: string[],
		private readonly onConfirm: () => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		new Setting(contentEl).setName(this.title).setHeading();
		const list = contentEl.createEl("ul");
		for (const line of this.lines) list.createEl("li", { text: line });
		new Setting(contentEl)
			.addButton((button) =>
				button
					.setButtonText(t("modal.apply"))
					.setCta()
					.onClick(() => {
						this.close();
						this.onConfirm();
					}),
			)
			.addButton((button) => button.setButtonText(t("modal.cancel")).onClick(() => this.close()));
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
