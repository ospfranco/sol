import { LegendList } from '@legendapp/list/react-native'
import { Icons } from 'assets'
import clsx from 'clsx'
import Favicon from 'components/Favicon'
import { FileIcon } from 'components/FileIcon'
import { LineIcon } from 'components/LineIcon'
import { MySwitch } from 'components/MySwitch'
import { SettingsButton, SettingsTitle } from 'components/Settings'
import { renderToKeys } from 'lib/shortcuts'
import { useBoolean } from 'hooks'
import { observer } from 'mobx-react-lite'
import {
  Image,
  Text,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
} from 'react-native'
import { useStore } from 'store'
import { ItemType } from 'lib/item'
import { useState, useEffect, useMemo } from 'react'
import { Input } from 'components/Input'

// Helper to check if a shortcut matches the search filter
function shortcutMatchesFilter(shortcut: string | undefined, filter: string): boolean {
  if (!shortcut) return false

  // Normalize both strings for comparison
  const normalizedShortcut = shortcut.toLowerCase().split('+').sort().join('+')
  const normalizedFilter = filter.toLowerCase().split('+').sort().join('+')

  // Exact match
  if (normalizedShortcut === normalizedFilter) return true

  // Check if all filter parts are contained in the shortcut
  const filterParts = filter.toLowerCase().split('+')
  const shortcutParts = shortcut.toLowerCase().split('+')

  return filterParts.every(part => shortcutParts.includes(part))
}

const RenderItem = observer(({ item }: any) => {
  const store = useStore()
  const itemShortcut = store.ui.shortcuts[item.id]
  const isDisabled = store.ui.isItemDisabled(item.id)
  const [hovered, hoverOn, hoverOff] = useBoolean()

  return (
    <View
      // @ts-expect-error
      onMouseEnter={hoverOn}
      onMouseLeave={hoverOff}
      className={clsx(
        'flex-row items-center h-[48px] px-[14px] gap-[12px] border-b-[0.5px] border-color',
        {'opacity-50': isDisabled},
      )}>
      {!!item.url && item.type !== ItemType.BOOKMARK && (
        <FileIcon url={item.url} className={'w-6 h-6'} />
      )}
      {item.type !== ItemType.CUSTOM && !!item.icon && <Text>{item.icon}</Text>}
      {item.type === ItemType.CUSTOM && !!item.icon && (
        <View className="w-6 h-6 rounded-md items-center justify-center chip">
          {/* @ts-expect-error */}
          {Icons[item.icon] && (
            <Image
              // @ts-expect-error
              source={Icons[item.icon]}
              style={{
                tintColor: item.color,
                height: 16,
                width: 16,
              }}
            />
          )}
        </View>
      )}
      {!!item.iconImage && (
        <Image
          source={item.iconImage}
          className="w-6 h-6"
          resizeMode="contain"
        />
      )}
      {!!item.IconComponent && <item.IconComponent />}
      {item.type === ItemType.BOOKMARK && (
        <Favicon
          icon={item.favicon}
          fallback={item.faviconFallback}
          className="h-6 w-6"
        />
      )}
      <Text className="flex-1 text text-[14px]" numberOfLines={1}>
        {item.name}
      </Text>
      <TouchableWithoutFeedback
        onPress={() => {
          if (!isDisabled) {
            store.shortcuts.setShowKeyboardRecorderForItem(true, item.id)
          }
        }}>
        <View
          className="flex-row h-full min-w-[96px] items-center justify-end"
          testID="item-shortcut">
          <View className="flex-row gap-1 items-center">
            {!isDisabled && itemShortcut ? (
              <View className="flex-row items-center gap-1">
                {renderToKeys(itemShortcut)}
                <TouchableOpacity
                  testID="item-shortcut-clear"
                  onPress={() => {
                    store.shortcuts.setShortcut(item.id, '')
                  }}>
                  <LineIcon name="close" size={14} />
                </TouchableOpacity>
              </View>
            ) : (
              hovered && !isDisabled && (
                <Text className="text-xs darker-text">Set shortcut</Text>
              )
            )}
          </View>
        </View>
      </TouchableWithoutFeedback>
      <MySwitch
        value={!isDisabled}
        onValueChange={v => {
          if (v) {
            store.ui.enableItem(item.id)
          } else {
            store.ui.disableItem(item.id)
          }
        }}
      />
    </View>
  )
})


export const Items = observer(() => {
  const store = useStore()
  const [query, setQuery] = useState('')
  const shortcutSearchFilter = store.shortcuts.shortcutSearchFilter

  // Clear query on unmount
  // biome-ignore lint/correctness/useExhaustiveDependencies: only on unmount
  useEffect(() => {
    return () => {
      store.ui.setQuery('')
      store.shortcuts.clearShortcutSearch()
    }
  }, [])

  // Update store query for fuzzy search
  const handleQueryChange = (text: string) => {
    setQuery(text)
    store.ui.setQuery(text)
  }

  // Filter items based on shortcut search filter
  const filteredItems = useMemo(() => {
    let items = store.ui.items

    // If there's a shortcut filter, filter items by shortcut
    if (shortcutSearchFilter) {
      items = items.filter(item => {
        const itemShortcut = store.ui.shortcuts[item.id]
        return shortcutMatchesFilter(itemShortcut, shortcutSearchFilter)
      })
    }

    return items
  }, [store.ui.items, shortcutSearchFilter, store.ui.shortcuts])

  return (
    <View className="flex-1 pt-[14px] pr-[18px] pb-[18px] pl-[8px]">
      <SettingsTitle title="Items">
        <SettingsButton
          title="Restore defaults"
          onPress={() =>
            store.ui.confirm(
              'Restore Default Shortcuts',
              store.shortcuts.restoreDefaultShorcuts,
            )
          }
        />
      </SettingsTitle>
      <View className="flex-row items-center gap-[8px] h-[30px] mb-[12px]">
        <Input
          bordered
          value={query}
          onChangeText={handleQueryChange}
          placeholder="Type to search..."
          testID="items-search"
          className="flex-1"
          autoCorrect={false}
          autoCapitalize="none"
          clearButtonMode="while-editing"
        />
        {shortcutSearchFilter && (
          <View className="control">
            {renderToKeys(shortcutSearchFilter)}
            <TouchableOpacity onPress={store.shortcuts.clearShortcutSearch}>
              <LineIcon name="close" size={14} />
            </TouchableOpacity>
          </View>
        )}
        <TouchableOpacity
          onPress={store.shortcuts.startShortcutSearch}
          className="control">
          <LineIcon name="keyboard" />
        </TouchableOpacity>
      </View>
      <View className="flex-1 card overflow-hidden">
        <LegendList
          className="flex-1"
          data={filteredItems}
          keyExtractor={item => item.id}
          renderItem={RenderItem}
          showsVerticalScrollIndicator={false}
          recycleItems
        />
      </View>
    </View>
  )
})
