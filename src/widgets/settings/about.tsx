import {Assets} from 'assets'
import {SettingsButton, SettingsTitle} from 'components/Settings'
import {Image, Linking, Text, View} from 'react-native'
import packageInfo from '../../../package.json'

export const About = () => (
  <View className="flex-1 pt-[14px] pr-[18px] pb-[18px] pl-[8px]">
    <SettingsTitle title="About" />
    <View className="flex-1 items-center justify-center pb-[28px]">
      <Image source={Assets.logoMinimal} style={{height: 128, width: 128}} />
      <Text className="text text-[22px] font-semibold mt-[18px]">Sol</Text>
      <Text className="darker-text text-xs mt-[2px]">
        {packageInfo.version}
      </Text>
      <View className="flex-row items-center gap-[7px] mt-[14px]">
        <Text className="darker-text text-[13px]">by</Text>
        <Image
          source={Assets.OSP}
          className="h-[20px] w-[20px] rounded-full"
        />
        <Text className="text text-[13px]">ospfranco</Text>
      </View>
      <View className="flex-row gap-[8px] mt-[22px]">
        <SettingsButton
          title="Follow on X"
          onPress={() => Linking.openURL('https://x.com/ospfranco')}
        />
        <SettingsButton
          title="Website"
          onPress={() => Linking.openURL('https://sol.ospfranco.com/')}
        />
      </View>
    </View>
  </View>
)
