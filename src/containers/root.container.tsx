import clsx from 'clsx'
import {PermissionsBar} from 'components/PermissionsBar'
import {observer} from 'mobx-react-lite'
import {Text, TouchableOpacity, View} from 'react-native'
import {useStore} from 'store'
import {Widget} from 'lib/item'
import {CreateItemWidget} from 'widgets/createItem.widget'
import {EmojisWidget} from 'widgets/emojis.widget'
import {OnboardingWidget} from 'widgets/onboarding.widget'
import {SearchWidget, searchHeight} from 'widgets/search.widget'
import {SettingsWidget} from 'widgets/settings.widget'
import {TranslationWidget} from 'widgets/translation.widget'

export const RootContainer = observer(() => {
  const store = useStore()
  const widget = store.ui.focusedWidget

  let subWindow = (
    <View
      // The question needs the full height: a global shortcut asks it on an empty search too.
      className={clsx({fullWindow: store.ui.confirmDialogShown})}
      style={
        !!store.ui.query && !store.ui.confirmDialogShown
          ? {height: searchHeight(store.ui.searchItems)}
          : undefined
      }>
      <SearchWidget />

      <PermissionsBar />
    </View>
  )

  if (widget === Widget.EMOJIS) {
    subWindow = (
      <View className="fullWindow">
        <EmojisWidget />
      </View>
    )
  }

  if (widget === Widget.CREATE_ITEM) {
    subWindow = (
      <View className="fullWindow">
        <CreateItemWidget />
      </View>
    )
  }

  if (widget === Widget.ONBOARDING) {
    subWindow = (
      <View className="fullWindow">
        <OnboardingWidget />
      </View>
    )
  }

  if (widget === Widget.TRANSLATION) {
    subWindow = (
      <View className="fullWindow">
        <TranslationWidget />
      </View>
    )
  }

  if (widget === Widget.SETTINGS) {
    subWindow = (
      <View className="fullWindow">
        <SettingsWidget />
      </View>
    )
  }

  return (
    <View>
      <View onLayout={store.ui.setWindowHeight}>{subWindow}</View>
      {store.ui.confirmDialogShown && (
        <View className="absolute bottom-0 top-0 left-0 right-0 bg-black/30 items-center justify-center">
          <View className="sheet w-80 p-5 gap-1 rounded-2xl">
            <Text className="text font-semibold">{store.ui.confirmTitle}</Text>
            <Text className="darker-text text-sm mb-3">Are you sure you want to proceed?</Text>
            <TouchableOpacity
              onPress={() => {
                store.ui.executeConfirmCallback()
              }}>
              <View className="primary rounded-lg w-full h-8 items-center justify-center">
                <Text className="on-primary text-sm font-medium">Proceed</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => {
                store.ui.closeConfirm()
              }}>
              <View className="chip rounded-lg w-full h-8 mt-1 items-center justify-center">
                <Text className="text text-sm">Cancel</Text>
              </View>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </View>
  )
})
