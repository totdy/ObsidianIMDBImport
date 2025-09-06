const { Plugin, Modal, Notice, PluginSettingTab, Setting } = require('obsidian');

module.exports = class ImdbImportPlugin extends Plugin {
  async onload() {
    // load saved settings
    this.settings = Object.assign({ apiKey: '' }, await this.loadData());

    // add settings tab
    this.addSettingTab(new ImdbSettingTab(this.app, this));

    // add command
    this.addCommand({
      id: 'ObsidianIMDBImport',
      name: 'Import film from IMDb ID',
      callback: () => {
        new ImdbModal(this.app, async (filmId, watched) => {
          await this.importFilm(filmId, watched);
        }).open();
      },
    });
  }

  async importFilm(filmId, watched) {
    if (!filmId) {
      new Notice('No IMDb ID provided.');
      return;
    }

    if (!this.settings.apiKey) {
      new Notice('Please set your OMDb API key in the plugin settings.');
      return;
    }

    const url = `https://www.omdbapi.com/?i=${encodeURIComponent(filmId)}&apikey=${this.settings.apiKey}`;

    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error('API request failed.');
      const data = await response.json();

      if (data.Response === 'False') {
        new Notice(`Error: ${data.Error}`);
        return;
      }

      // Convert JSON to YAML frontmatter
      const yaml = this.jsonToYaml(data);
      const content = `---\nWatched: ${watched}\n${yaml}---\n`;

      // Save to Shows/data/filmID.md
      const filePath = `Shows/data/${filmId}.md`;

      // overwrite if exists
      const existing = this.app.vault.getAbstractFileByPath(filePath);
      if (existing) {
        await this.app.vault.modify(existing, content);
      } else {
        await this.app.vault.create(filePath, content);
      }

      new Notice(`Film saved to ${filePath}`);
    } catch (err) {
      console.error(err);
      new Notice('Failed to fetch or save film.');
    }
  }

  jsonToYaml(obj) {
    const lines = [];
    for (const key in obj) {
      let val = obj[key];
      if (typeof val === 'object') {
        val = JSON.stringify(val);
      }
      lines.push(`${key}: "${String(val).replace(/"/g, '\\"')}"`);
    }
    return lines.join('\n') + '\n';
  }
};

// Modal with IMDb ID + Watched fields
class ImdbModal extends Modal {
  constructor(app, onSubmit) {
    super(app);
    this.onSubmit = onSubmit;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.createEl('h2', { text: 'Enter IMDb ID' });

    const filmID = contentEl.createEl('input', { type: 'text', placeholder: 'e.g. tt0111161' });
    filmID.style.width = '100%';

    contentEl.createEl('h2', { text: 'Watched?' });

    const watched = contentEl.createEl('input', { type: 'text', placeholder: 'e.g. S*EP*' });
    watched.style.width = '100%';

    const btn = contentEl.createEl('button', { text: 'Add' });
    btn.style.marginTop = '10px';

    btn.addEventListener('click', () => {
      const filmIDTrimed = filmID.value.trim();
      const watchedTrimed = watched.value.trim();
      if (filmIDTrimed) {
        this.onSubmit(filmIDTrimed, watchedTrimed);
        this.close();
      } else {
        new Notice('Please enter an IMDb ID.');
      }
    });
  }

  onClose() {
    this.contentEl.empty();
  }
}

// Settings tab to enter API key
class ImdbSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl('h2', { text: 'IMDb Importer Settings' });

    new Setting(containerEl)
      .setName('OMDb API Key')
      .setDesc('Enter your OMDb API key from https://www.omdbapi.com/')
      .addText(text =>
        text
          .setPlaceholder('Your API key')
          .setValue(this.plugin.settings.apiKey)
          .onChange(async (value) => {
            this.plugin.settings.apiKey = value.trim();
            await this.plugin.saveData(this.plugin.settings);
          })
      );
  }
}
