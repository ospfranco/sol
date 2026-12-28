import {Assets} from 'assets'
import {Image, View} from 'react-native'

// Fork: a bookmark's icon as its browser keeps it on disk (`bookmarks.getBookmarkIcons`), or a generic one.
// Never from the network: that would tell others which sites are bookmarked.
const Favicon = ({
  icon,
  fallback,
  style,
  className,
}: {
  icon?: string | null
  fallback: any
  style?: any
  className?: string
}) => {
  return (
    <View className="relative dark:bg-transparent">
      <Image
        testID={icon ? 'bookmark-icon' : 'bookmark-icon-generic'}
        source={icon ? {uri: icon} : Assets.network}
        className={`w-5 h-5 rounded ${className}`}
        style={style}
        resizeMode="contain"
      />
      <Image
        source={fallback}
        className="absolute w-4 h-4 rounded-lg -bottom-1 -right-1"
        resizeMode="contain"
      />
    </View>
  )
}

export default Favicon
