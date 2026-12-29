import { SettingsCard, SettingsPage, SettingsRow } from "components/Settings";
import { solNative } from "lib/SolNative";
import { observer } from "mobx-react-lite";
import type { FC } from "react";
import { Text } from "react-native";
import { useStore } from "store";

export const Scripts: FC = observer(() => {
	const { scripts } = useStore().scripts;

	return (
		<SettingsPage title="Scripts">
			<SettingsCard>
				<SettingsRow
					title="Folder"
					// Fork: derived from the config root, not /Users/<name>
					note={`${solNative.configRoot}/scripts`}
				/>
				<SettingsRow
					title="Name and icon"
					note={"Two comments in the script: # name: Script Name and # icon: 🚀"}
				/>
			</SettingsCard>
			{scripts.length > 0 && (
				<SettingsCard>
					{scripts.map((script) => (
						<SettingsRow
							key={script.id}
							title={`${script.icon}  ${script.name}`}
						>
							<Text className="darker-text text-[12.5px]">
								{script.id.replace("script-", "")}
							</Text>
						</SettingsRow>
					))}
				</SettingsCard>
			)}
		</SettingsPage>
	);
});
