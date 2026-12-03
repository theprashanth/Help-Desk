package com.helpdesk.sdk.ui

import android.content.Context
import android.os.Build
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.staggeredgrid.LazyVerticalStaggeredGrid
import androidx.compose.foundation.lazy.staggeredgrid.StaggeredGridCells
import androidx.compose.foundation.lazy.staggeredgrid.items
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.ImageLoader
import coil3.compose.AsyncImage
import coil3.gif.AnimatedImageDecoder
import coil3.gif.GifDecoder
import com.helpdesk.sdk.HDGif
import com.helpdesk.sdk.Localizer
import com.helpdesk.sdk.MessengerStore
import kotlinx.coroutines.delay

/** The SDK's own image loader, which plays GIFs (the app's Coil setup, if any, is left alone). */
internal object Images {
    @Volatile private var loader: ImageLoader? = null
    fun loader(context: Context): ImageLoader = loader ?: synchronized(this) {
        loader ?: ImageLoader.Builder(context.applicationContext)
            .components { if (Build.VERSION.SDK_INT >= 28) add(AnimatedImageDecoder.Factory()) else add(GifDecoder.Factory()) }
            // Kept on disk, so logos and photos still show when the server can't be reached
            .diskCache {
                coil3.disk.DiskCache.Builder()
                    .directory(okio.Path.Companion.run { java.io.File(context.applicationContext.cacheDir, "helpdesk/images").toOkioPath() })
                    .maxSizeBytes(50L * 1024 * 1024)
                    .build()
            }
            .build().also { loader = it }
    }
}

/** A remote picture that plays when it's a GIF. */
@Composable
internal fun RemoteImage(url: String, modifier: Modifier = Modifier, contentScale: ContentScale = ContentScale.Fit) {
    AsyncImage(model = url, contentDescription = null, imageLoader = Images.loader(LocalContext.current), contentScale = contentScale, modifier = modifier)
}

/** Composer › GIF: search GIPHY (through the help desk) and tap one to send it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun GifPickerSheet(store: MessengerStore, l: Localizer, onPick: (HDGif) -> Unit, onDismiss: () -> Unit) {
    var query by remember { mutableStateOf("") }
    var gifs by remember { mutableStateOf<List<HDGif>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    LaunchedEffect(query) {
        if (query.isNotEmpty()) delay(350)
        loading = true
        gifs = store.searchGifs(query.trim()).orEmpty()
        loading = false
    }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp)) {
            OutlinedTextField(
                value = query, onValueChange = { query = it }, singleLine = true,
                placeholder = { Text(l.t("searchGifs")) },
                leadingIcon = { Icon(Icons.Filled.Search, null) },
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth(),
            )
            Box(Modifier.fillMaxWidth().heightIn(min = 200.dp, max = 460.dp).padding(top = 10.dp)) {
                if (!loading && gifs.isEmpty()) Text(l.t("noGifs"), color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.align(Alignment.TopCenter).padding(top = 32.dp))
                // Two columns of whole GIFs, each at its own shape (nothing cropped)
                LazyVerticalStaggeredGrid(StaggeredGridCells.Fixed(2), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalItemSpacing = 6.dp) {
                    items(gifs, key = { it.id }) { g ->
                        RemoteImage(g.preview, Modifier.fillMaxWidth().aspectRatio(g.ratio).clip(RoundedCornerShape(10.dp))
                            .background(MaterialTheme.colorScheme.surfaceVariant).clickable { onPick(g) }, ContentScale.Crop)
                    }
                }
            }
            Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalArrangement = Arrangement.End) {
                if (gifs.isNotEmpty()) Text("Powered by GIPHY", fontSize = 11.sp, color = MaterialTheme.colorScheme.outline)
            }
        }
    }
}
