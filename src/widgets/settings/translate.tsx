import { Dropdown } from "components/Dropdown";
import { SettingsCard, SettingsPage, SettingsRow } from "components/Settings";
import { languages } from "lib/languages";
import { observer } from "mobx-react-lite";
import { useStore } from "store";

const LANGUAGES = Object.values(languages).map((v) => ({
	label: v.name,
	value: v.code,
}));

export const Translate = observer(() => {
	const store = useStore();

	return (
		<SettingsPage title="Translation">
			<SettingsCard>
				<SettingsRow title="First language">
					<Dropdown
						value={store.ui.firstTranslationLanguage}
						onValueChange={(v) =>
							store.ui.setFirstTranslationLanguage(v as string)
						}
						options={LANGUAGES}
					/>
				</SettingsRow>
				<SettingsRow title="Second language">
					<Dropdown
						value={store.ui.secondTranslationLanguage}
						onValueChange={(v) =>
							store.ui.setSecondTranslationLanguage(v as string)
						}
						options={LANGUAGES}
					/>
				</SettingsRow>
				<SettingsRow title="Third language">
					<Dropdown
						value={store.ui.thirdTranslationLanguage ?? ""}
						onValueChange={(v) =>
							store.ui.setThirdTranslationLanguage((v as string) || null)
						}
						options={[{ label: "None", value: "" }, ...LANGUAGES]}
					/>
				</SettingsRow>
			</SettingsCard>
		</SettingsPage>
	);
});
