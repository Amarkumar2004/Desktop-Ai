use serde::Deserialize;
use serde_json::Value;
use std::ffi::c_void;
use std::time::{Duration, Instant};
use windows::core::{w, PCWSTR};
use windows::Win32::Networking::WinHttp::*;

pub(super) struct Video {
    pub id: String,
    pub title: String,
}

pub(super) fn search_url(query: &str) -> Result<tauri::Url, String> {
    tauri::Url::parse_with_params(
        "https://www.youtube.com/results",
        &[("search_query", query), ("hl", "en")],
    )
    .map_err(|_| "Could not form a YouTube search.".into())
}

pub(super) fn find_video(
    query: &str,
    url: &tauri::Url,
    check_cancel: &impl Fn() -> Result<(), &'static str>,
) -> Result<Video, String> {
    let html = fetch_results(url, check_cancel)?;
    let data = ["var ytInitialData = ", "window[\"ytInitialData\"] = "]
        .into_iter()
        .find_map(|marker| html.split_once(marker).map(|(_, value)| value))
        .ok_or("YouTube did not return a readable search result.")?;
    let data = Value::deserialize(&mut serde_json::Deserializer::from_str(data.trim_start()))
        .map_err(|_| "YouTube returned unreadable search results.")?;
    choose_video(query, &data).ok_or_else(|| {
        "No unambiguous song matched your request. Add the artist name or use the exact video link."
            .into()
    })
}

fn words(text: &str) -> Vec<String> {
    text.to_lowercase()
        .split(|ch: char| !ch.is_alphanumeric() && !('\u{0900}'..='\u{097f}').contains(&ch))
        .filter(|term| !term.is_empty())
        .map(str::to_owned)
        .collect()
}

fn result_text(item: &Value) -> String {
    item["simpleText"]
        .as_str()
        .map(str::to_owned)
        .unwrap_or_else(|| {
            item["runs"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|run| run["text"].as_str())
                .collect::<String>()
        })
}

pub(super) fn valid_video_id(id: &str) -> bool {
    id.len() == 11
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}

#[cfg(test)]
fn same_title(left: &str, right: &str) -> bool {
    let left = words(left);
    let right = words(right);
    if left.is_empty() || right.is_empty() {
        return false;
    }
    left.starts_with(&right) || right.starts_with(&left)
}

fn video_entry(entry: &Value) -> Option<(&str, String, String)> {
    if let Some(video) = entry.get("videoRenderer") {
        let id = video["videoId"].as_str().filter(|id| valid_video_id(id))?;
        return Some((
            id,
            result_text(&video["title"]),
            result_text(&video["ownerText"]),
        ));
    }
    let video = entry.get("lockupViewModel")?;
    if video["contentType"].as_str()? != "LOCKUP_CONTENT_TYPE_VIDEO" {
        return None;
    }
    let id = video["contentId"]
        .as_str()
        .filter(|id| valid_video_id(id))?;
    let metadata = video.pointer("/metadata/lockupMetadataViewModel")?;
    let title = metadata.pointer("/title/content")?.as_str()?.to_owned();
    let channel = metadata
        .pointer("/metadata/contentMetadataViewModel/metadataRows")
        .and_then(Value::as_array)
        .and_then(|rows| {
            rows.iter()
                .find(|row| {
                    row.pointer("/lockupContentMetadataRowExtension/contentType")
                        .and_then(Value::as_str)
                        == Some("METADATA_ROW_CONTENT_TYPE_BYLINE")
                })
                .or_else(|| rows.first())
        })
        .and_then(|row| row.pointer("/metadataParts/0/text/content"))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    Some((id, title, channel))
}

fn choose_video(query: &str, data: &Value) -> Option<Video> {
    let mut requested = words(query);
    let has_music_word = requested.iter().any(|term| term == "song");
    if requested.last().is_some_and(|word| word == "song") && requested.len() > 1 {
        requested.pop();
    }
    if requested.is_empty() {
        return None;
    }
    let song_and_artist = requested
        .iter()
        .position(|word| word == "by")
        .filter(|&index| index > 0 && index + 1 < requested.len())
        .map(|index| (&requested[..index], &requested[index + 1..]));
    let sections = data
        .pointer(
            "/contents/twoColumnSearchResultsRenderer/primaryContents/sectionListRenderer/contents",
        )?
        .as_array()?;
    let entries = sections
        .iter()
        .filter_map(|section| section.pointer("/itemSectionRenderer/contents")?.as_array())
        .flatten()
        .filter_map(video_entry)
        .take(30);
    let mut candidates = Vec::new();
    for (id, title, channel) in entries {
        let title_words = words(&title);
        let channel_words = words(&channel);
        let variant_words = [
            "reaction", "cover", "remix", "karaoke", "slowed", "sped", "tutorial", "review",
        ];
        if variant_words.iter().any(|variant| {
            title_words.iter().any(|word| word == variant)
                && !requested.iter().any(|word| word == variant)
        }) {
            continue;
        }
        let exact_phrase = title_words
            .windows(requested.len())
            .any(|part| part == requested.as_slice());
        let title_count = requested
            .iter()
            .filter(|term| title_words.contains(term))
            .count();
        let all_matched = requested
            .iter()
            .all(|term| title_words.contains(term) || channel_words.contains(term));
        let title_then_channel = requested.starts_with(&title_words)
            && !title_words.is_empty()
            && requested[title_words.len()..]
                .iter()
                .all(|term| channel_words.contains(term));
        let artist_match = song_and_artist.filter(|(song, artist)| {
            title_words.windows(song.len()).any(|part| part == *song)
                && (title_words.windows(artist.len()).any(|part| part == *artist)
                    || channel_words.windows(artist.len()).any(|part| part == *artist))
        });
        let artist_channel = artist_match.is_some_and(|(_, artist)| {
            let name = artist.concat();
            let owner = channel_words.concat();
            owner == name || owner.strip_suffix("vevo") == Some(name.as_str())
        });
        let literal_match = all_matched
            && title_count > 0
            && (requested.len() == 1 || exact_phrase || title_count >= 2 || title_then_channel);
        if !literal_match && artist_match.is_none() {
            continue;
        }
        if has_music_word
            && requested.len() == 1
            && title_words.len() > 1
            && !title_words.starts_with(&requested)
        {
            continue;
        }
        let score = if artist_channel && title_words.iter().any(|word| word == "official") {
            6
        } else if artist_channel || title_words == requested {
            5
        } else if title_words.starts_with(&requested) {
            4
        } else if exact_phrase {
            3
        } else if artist_match.is_some() {
            3
        } else {
            2
        };
        if candidates
            .iter()
            .any(|(_, existing, _): &(u8, Video, String)| existing.id == id)
        {
            continue;
        }
        candidates.push((
            score,
            Video {
                id: id.into(),
                title,
            },
            channel,
        ));
    }
    candidates.sort_by_key(|(score, _, _)| std::cmp::Reverse(*score));
    let (score, first, owner) = candidates.first()?;
    if requested.len() == 1
        && candidates
            .iter()
            .skip(1)
            .any(|(other_score, _, other_owner)| other_score == score && other_owner != owner)
    {
        return None;
    }
    Some(Video {
        id: first.id.clone(),
        title: first.title.clone(),
    })
}

struct HttpHandle(*mut c_void);

impl HttpHandle {
    fn new(handle: *mut c_void) -> Result<Self, String> {
        if handle.is_null() {
            Err(windows::core::Error::from_win32().to_string())
        } else {
            Ok(Self(handle))
        }
    }
}

impl Drop for HttpHandle {
    fn drop(&mut self) {
        let _ = unsafe { WinHttpCloseHandle(self.0) };
    }
}

fn fetch_results(
    url: &tauri::Url,
    check_cancel: &impl Fn() -> Result<(), &'static str>,
) -> Result<String, String> {
    let path: Vec<u16> = format!("{}?{}", url.path(), url.query().unwrap_or_default())
        .encode_utf16()
        .chain([0])
        .collect();
    let deadline = Instant::now() + Duration::from_secs(7);
    let failed = |_| "YouTube search did not respond.".to_owned();
    unsafe {
        let session = HttpHandle::new(WinHttpOpen(
            w!("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36"),
            WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, PCWSTR::null(), PCWSTR::null(), 0,
        ))?;
        WinHttpSetTimeouts(session.0, 1600, 2200, 2200, 2400).map_err(failed)?;
        let connection = HttpHandle::new(WinHttpConnect(session.0, w!("www.youtube.com"), 443, 0))?;
        let request = HttpHandle::new(WinHttpOpenRequest(
            connection.0,
            w!("GET"),
            PCWSTR(path.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            std::ptr::null(),
            WINHTTP_FLAG_SECURE | WINHTTP_FLAG_ESCAPE_DISABLE_QUERY,
        ))?;
        let redirect_policy = WINHTTP_OPTION_REDIRECT_POLICY_NEVER.to_ne_bytes();
        WinHttpSetOption(
            Some(request.0.cast_const()),
            WINHTTP_OPTION_REDIRECT_POLICY,
            Some(&redirect_policy),
        )
        .map_err(failed)?;
        check_cancel()?;
        WinHttpSendRequest(request.0, None, None, 0, 0, 0).map_err(failed)?;
        WinHttpReceiveResponse(request.0, std::ptr::null_mut()).map_err(failed)?;
        let mut status = 0u32;
        let mut size = 4;
        WinHttpQueryHeaders(
            request.0,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            PCWSTR::null(),
            Some((&mut status as *mut u32).cast()),
            &mut size,
            std::ptr::null_mut(),
        )
        .map_err(failed)?;
        if status != 200 {
            return Err(format!("YouTube search returned HTTP {status}."));
        }
        let mut body = Vec::new();
        let mut chunk = [0u8; 32768];
        loop {
            check_cancel()?;
            if Instant::now() >= deadline {
                return Err("YouTube search timed out.".into());
            }
            let mut read = 0u32;
            WinHttpReadData(
                request.0,
                chunk.as_mut_ptr().cast(),
                chunk.len() as u32,
                &mut read,
            )
            .map_err(failed)?;
            if read == 0 {
                break;
            }
            body.extend_from_slice(&chunk[..read as usize]);
            if body.len() > 4 * 1024 * 1024 {
                return Err("YouTube returned too much search data.".into());
            }
        }
        String::from_utf8(body).map_err(|_| "YouTube returned unreadable search text.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn results(items: Value) -> Value {
        json!({"contents": {"twoColumnSearchResultsRenderer": {"primaryContents": {"sectionListRenderer": {
            "contents": [{"itemSectionRenderer": {"contents": items}}]
        }}}}})
    }

    #[test]
    fn picks_the_matching_song_over_earlier_unrelated_items() {
        let data = results(json!([
            {"videoRenderer":{"videoId":"abcdefghijk","title":{"simpleText":"Unrelated hit"}}},
            {"videoRenderer":{"videoId":"lmnopqrstuv","title":{"simpleText":"Tum Hi Ho Reaction"}}},
            {"videoRenderer":{"videoId":"Umqb9KENgmk","title":{"simpleText":"Tum Hi Ho | Aashiqui 2"}}}
        ]));
        assert_eq!(choose_video("Tum Hi Ho", &data).unwrap().id, "Umqb9KENgmk");
        assert!(choose_video("Different Song", &data).is_none());
    }

    #[test]
    fn picks_video_lockups_and_ignores_youtube_mixes() {
        let data = results(json!([
            {"lockupViewModel":{"contentType":"LOCKUP_CONTENT_TYPE_PLAYLIST","contentId":"abcdefghijk",
              "metadata":{"lockupMetadataViewModel":{"title":{"content":"Tum Hi Ho"}}}}},
            {"lockupViewModel":{"contentType":"LOCKUP_CONTENT_TYPE_VIDEO","contentId":"BjL7AuPsmEk",
              "metadata":{"lockupMetadataViewModel":{"title":{"content":"Tum Hi Ho"},"metadata":{
                "contentMetadataViewModel":{"metadataRows":[{"metadataParts":[{"text":{"content":"Arijit Singh"}}]}]}
              }}}}}
        ]));
        assert_eq!(
            choose_video("Tum Hi Ho Arijit Singh", &data).unwrap().id,
            "BjL7AuPsmEk"
        );
    }

    #[test]
    fn rejects_ambiguous_short_titles_on_different_channels() {
        let data = results(json!([
            {"videoRenderer":{"videoId":"abcdefghijk","title":{"simpleText":"Run"},"ownerText":{"simpleText":"Artist One"}}},
            {"videoRenderer":{"videoId":"lmnopqrstuv","title":{"simpleText":"Run"},"ownerText":{"simpleText":"Artist Two"}}}
        ]));
        assert!(choose_video("Run song", &data).is_none());
        assert_eq!(
            choose_video("Run Artist Two", &data).unwrap().id,
            "lmnopqrstuv"
        );
    }

    #[test]
    fn resolves_song_by_artist_without_matching_the_word_by() {
        let data = results(json!([
            {"videoRenderer":{"videoId":"abcdefghijk","title":{"simpleText":"Believer"},"ownerText":{"simpleText":"Other Artist"}}},
            {"videoRenderer":{"videoId":"aaaabbbbccc","title":{"simpleText":"Imagine Dragons - Believer (Lyrics)"},"ownerText":{"simpleText":"Lyrics Channel"}}},
            {"videoRenderer":{"videoId":"lmnopqrstuv","title":{"simpleText":"Imagine Dragons Believer Cover"},"ownerText":{"simpleText":"Cover Artist"}}},
            {"videoRenderer":{"videoId":"7wtfhZwyrcc","title":{"simpleText":"Imagine Dragons - Believer (Official Music Video)"},"ownerText":{"simpleText":"ImagineDragons"}}},
            {"videoRenderer":{"videoId":"zyxwvutsrqp","title":{"simpleText":"Stand By Me"},"ownerText":{"simpleText":"Ben E. King"}}}
        ]));
        assert_eq!(
            choose_video("Believer by Imagine Dragons", &data).unwrap().id,
            "7wtfhZwyrcc"
        );
        assert_eq!(choose_video("Stand By Me", &data).unwrap().id, "zyxwvutsrqp");
    }

    #[test]
    #[ignore = "requires a live YouTube connection"]
    fn live_search_resolves_tum_hi_ho() {
        let query = "Tum Hi Ho";
        let start = Instant::now();
        let video = find_video(query, &search_url(query).unwrap(), &|| Ok(())).unwrap();
        assert!(same_title(query, &video.title));
        println!(
            "Resolved {} ({}) in {:?}",
            video.title,
            video.id,
            start.elapsed()
        );
    }

    #[test]
    #[ignore = "requires a live YouTube connection"]
    fn live_search_resolves_believer_by_artist() {
        let query = "Believer by Imagine Dragons";
        let video = find_video(query, &search_url(query).unwrap(), &|| Ok(())).unwrap();
        assert_eq!(video.id, "7wtfhZwyrcc");
    }
}
