use std::{io::Cursor, sync::LazyLock};

use base64::{engine::general_purpose::STANDARD, Engine};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader};
use regex::Regex;
use serde::{Deserialize, Serialize};

use crate::{deadline_suggestions, error, web_url, Deadline, Result};

pub const MAX_IMAGE_BYTES: usize = 24 * 1024 * 1024;
pub const MAX_IMAGE_PIXELS: u64 = 48_000_000;

pub struct CaptureImage {
    pub mime: String,
    pub bytes: Vec<u8>,
}

impl CaptureImage {
    pub fn from_data_url(data_url: &str) -> Result<Self> {
        let (header, encoded) = data_url
            .split_once(',')
            .ok_or_else(|| error("Chrome sent an invalid screenshot."))?;
        if !header.starts_with("data:image/") || !header.ends_with(";base64") {
            return Err(error("Chrome sent an unsupported screenshot format."));
        }
        if encoded.len() > MAX_IMAGE_BYTES.div_ceil(3) * 4 {
            return Err(error("Choose an image smaller than 24 MB."));
        }
        let bytes = STANDARD
            .decode(encoded)
            .map_err(|_| error("The screenshot could not be decoded."))?;
        Self::new(bytes)
    }

    pub fn new(bytes: Vec<u8>) -> Result<Self> {
        if bytes.len() > MAX_IMAGE_BYTES {
            return Err(error("Choose an image smaller than 24 MB."));
        }
        let format =
            image::guess_format(&bytes).map_err(|_| error("Choose a PNG, JPEG, or WebP image."))?;
        let mime = match format {
            ImageFormat::Png => "image/png",
            ImageFormat::Jpeg => "image/jpeg",
            ImageFormat::WebP => "image/webp",
            _ => return Err(error("Choose a PNG, JPEG, or WebP image.")),
        };
        let dimensions = ImageReader::with_format(Cursor::new(&bytes), format)
            .into_dimensions()
            .map_err(|_| error("The image is damaged or unreadable."))?;
        if u64::from(dimensions.0) * u64::from(dimensions.1) > MAX_IMAGE_PIXELS {
            return Err(error("Choose an image below 48 megapixels."));
        }
        Ok(Self {
            mime: mime.to_string(),
            bytes,
        })
    }

    pub fn from_rgba(width: u32, height: u32, pixels: Vec<u8>) -> Result<Self> {
        if u64::from(width) * u64::from(height) > MAX_IMAGE_PIXELS {
            return Err(error("Choose an image below 48 megapixels."));
        }
        let rgba = image::RgbaImage::from_raw(width, height, pixels)
            .ok_or_else(|| error("The clipboard image is invalid."))?;
        let mut bytes = Cursor::new(Vec::new());
        DynamicImage::ImageRgba8(rgba)
            .write_to(&mut bytes, ImageFormat::Png)
            .map_err(|_| error("The clipboard image could not be saved."))?;
        Self::new(bytes.into_inner())
    }

    pub fn decode(&self) -> Result<DynamicImage> {
        let format = image::guess_format(&self.bytes)
            .map_err(|_| error("The capture has an unreadable image."))?;
        let reader = ImageReader::with_format(Cursor::new(&self.bytes), format);
        let mut decoder = reader
            .into_decoder()
            .map_err(|_| error("The capture has an unreadable image."))?;
        let orientation = decoder
            .orientation()
            .unwrap_or(image::metadata::Orientation::NoTransforms);
        let mut image = DynamicImage::from_decoder(decoder)
            .map_err(|_| error("The capture has an unreadable image."))?;
        image.apply_orientation(orientation);
        Ok(image)
    }

    pub fn data_url(&self) -> String {
        format!("data:{};base64,{}", self.mime, STANDARD.encode(&self.bytes))
    }

    pub fn vision_data_url(&self) -> Result<String> {
        let image = self.decode()?;
        let mut output = Vec::new();
        let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut output, 88);
        if image.width().max(image.height()) > 2400 {
            encoder.encode_image(&image.thumbnail(2400, 2400))
        } else {
            encoder.encode_image(&image)
        }
        .map_err(|_| error("The image could not be prepared for analysis."))?;
        Ok(format!(
            "data:image/jpeg;base64,{}",
            STANDARD.encode(output)
        ))
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Analysis {
    pub title: Option<String>,
    pub organization: Option<String>,
    pub deadline: Option<Deadline>,
    pub deadline_evidence: Vec<String>,
    pub links: Vec<String>,
    pub qr_codes: Vec<String>,
    pub text: String,
    pub ocr_error: Option<String>,
    #[serde(default)]
    pub ocr_attempted: bool,
}

static WEB_LINK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)\b(?:https?://|www\.)[^\s<>"']+"#).unwrap());
static ORGANIZATION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(?:organization|organiser|organizer|employer|company|hosted by|offered by)\s*[:\-–]\s*(.+)$").unwrap()
});

pub fn analyze_text(text: String, qr_codes: Vec<String>, source_title: Option<&str>) -> Analysis {
    let deadlines = deadline_suggestions(&text);
    let title = source_title
        .and_then(|value| nonempty(value, 240))
        .or_else(|| {
            text.lines()
                .map(str::trim)
                .find(|line| {
                    line.chars().count() >= 4
                        && line.chars().any(char::is_alphabetic)
                        && !line.to_ascii_lowercase().starts_with("http")
                        && !deadlines
                            .evidence
                            .iter()
                            .any(|evidence| evidence.starts_with(line))
                        && !ORGANIZATION.is_match(line)
                })
                .and_then(|line| nonempty(line, 240))
        });
    let organization = text
        .lines()
        .filter_map(|line| ORGANIZATION.captures(line.trim()))
        .find_map(|found| nonempty(&found[1], 240));
    let links = normalize_links(WEB_LINK.find_iter(&text).map(|value| {
        value
            .as_str()
            .trim_end_matches(['.', ',', ';', ')', ']', '}'])
    }));
    Analysis {
        title,
        organization,
        deadline: deadlines.deadline,
        deadline_evidence: deadlines.evidence,
        links,
        qr_codes,
        text,
        ocr_error: None,
        ocr_attempted: false,
    }
}

pub fn normalize_links<'a>(links: impl IntoIterator<Item = &'a str>) -> Vec<String> {
    let mut urls = Vec::new();
    for link in links {
        let expanded;
        let value = if link
            .get(..4)
            .is_some_and(|part| part.eq_ignore_ascii_case("www."))
        {
            expanded = format!("https://{link}");
            &expanded
        } else {
            link
        };
        if let Some(url) = web_url(value) {
            let value = url.to_string();
            if !urls.contains(&value) {
                urls.push(value);
            }
        }
    }
    urls
}

pub fn nonempty(value: &str, limit: usize) -> Option<String> {
    let value = value.trim();
    (!value.is_empty()).then(|| value.chars().take(limit).collect())
}

pub fn read_qr(image: &DynamicImage) -> Vec<String> {
    let mut codes = Vec::new();
    let scaled;
    let image = if image.width().max(image.height()) > 3400 {
        scaled = image.thumbnail(3400, 3400);
        &scaled
    } else {
        image
    };
    let mut prepared = rqrr::PreparedImage::prepare(image.to_luma8());
    for code in prepared.detect_grids() {
        if let Ok((_, payload)) = code.decode() {
            if !payload.is_empty() && !codes.contains(&payload) {
                codes.push(payload);
            }
        }
    }
    codes
}

#[cfg(feature = "ocr")]
pub struct Ocr(ocrs::OcrEngine);

#[cfg(feature = "ocr")]
impl Ocr {
    pub fn load(models: &std::path::Path) -> Result<Self> {
        let model = |name| {
            rten::Model::load_file(models.join(name))
                .map_err(|cause| error(format!("Could not load offline OCR model {name}: {cause}")))
        };
        let engine = ocrs::OcrEngine::new(ocrs::OcrEngineParams {
            detection_model: Some(model("text-detection.onnx")?),
            recognition_model: Some(model("text-recognition.onnx")?),
            ..Default::default()
        })
        .map_err(|_| error("Offline OCR could not start."))?;
        Ok(Self(engine))
    }

    pub fn read(&self, image: &DynamicImage) -> Result<String> {
        let pixels = if image.width().max(image.height()) > 2200 {
            image
                .resize(2200, 2200, image::imageops::FilterType::Triangle)
                .to_rgb8()
        } else {
            image.to_rgb8()
        };
        let (width, height) = pixels.dimensions();
        let source = ocrs::ImageSource::from_bytes(pixels.as_raw(), (width, height))
            .map_err(|_| error("Offline OCR could not read these image pixels."))?;
        let input = self
            .0
            .prepare_input(source)
            .map_err(|_| error("Offline OCR could not prepare the image."))?;
        self.0
            .get_text(&input)
            .map_err(|_| error("Offline OCR could not read this image."))
    }
}
