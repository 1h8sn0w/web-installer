import { BytesString, CustomFirmware } from "./types";

// esp_image_header_t: magic byte, offsets of the fields we need and sizes
const IMAGE_MAGIC = 0xe9;
const IMAGE_CHIP_ID_OFFSET = 12;
const IMAGE_HASH_APPENDED_OFFSET = 23;
const IMAGE_HEADER_SIZE = 24;
const SEGMENT_HEADER_SIZE = 8;
const CHIP_IDS: Record<number, string> = {
  0: "esp32",
  2: "esp32s2",
  5: "esp32c3",
  9: "esp32s3",
  12: "esp32c2",
  13: "esp32c6",
  16: "esp32h2",
  18: "esp32p4",
};

const PARTITION_TABLE_OFFSET = 0x8000;
const PARTITION_TABLE_MAX_SIZE = 0xc00;
const PARTITION_ENTRY_SIZE = 32;
const PARTITION_MAGIC = 0x50aa;
const PARTITION_TYPE_APP = 0x00;
const PARTITION_TYPE_DATA = 0x01;
const PARTITION_SUBTYPE_NVS = 0x02;

// esp_app_desc_t goes right after the image header and the first segment header
const APP_DESC_OFFSET = IMAGE_HEADER_SIZE + SEGMENT_HEADER_SIZE;
const APP_DESC_MAGIC = 0xabcd5432;

// Settings are always written to this partition, see EspFlasher.flash()
export const NVS_OFFSET = 0x9000;
export const NVS_SIZE = 0x6000;

// NVS key the firmware reads the Uptime Kuma push key from
const UPTIME_NVS_KEY = "uptime_key\0";

export class CustomFirmwareError extends Error {}

export const bytesToString = (bytes: Uint8Array): BytesString => {
  const chunkSize = 0x8000;
  let result = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    result += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return result;
};

const readCString = (bytes: Uint8Array, offset: number, maxLength: number) => {
  const raw = bytes.subarray(offset, offset + maxLength);
  const end = raw.indexOf(0);
  return new TextDecoder().decode(end === -1 ? raw : raw.subarray(0, end));
};

const readPartitions = (view: DataView) => {
  const partitions = [];
  for (
    let offset = PARTITION_TABLE_OFFSET;
    offset < PARTITION_TABLE_OFFSET + PARTITION_TABLE_MAX_SIZE &&
    offset + PARTITION_ENTRY_SIZE <= view.byteLength &&
    view.getUint16(offset, true) === PARTITION_MAGIC;
    offset += PARTITION_ENTRY_SIZE
  ) {
    partitions.push({
      type: view.getUint8(offset + 2),
      subtype: view.getUint8(offset + 3),
      offset: view.getUint32(offset + 4, true),
      size: view.getUint32(offset + 8, true),
    });
  }
  return partitions;
};

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

const sha256 = async (bytes: Uint8Array) =>
  toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));

/** Walks through the image segments and compares the SHA-256 that the build appends to the image. */
const isAppImageIntact = async (bytes: Uint8Array, start: number) => {
  const view = new DataView(bytes.buffer);
  const segmentsCount = bytes[start + 1];
  let offset = start + IMAGE_HEADER_SIZE;
  for (let i = 0; i < segmentsCount; i++) {
    if (offset + SEGMENT_HEADER_SIZE > bytes.length) {
      return false;
    }
    offset += SEGMENT_HEADER_SIZE + view.getUint32(offset + 4, true);
  }
  // 1-byte checksum is padded to 16 bytes from the beginning of the image
  const end = start + (Math.floor((offset - start) / 16) + 1) * 16;
  const hasHash = bytes[start + IMAGE_HASH_APPENDED_OFFSET] === 1;
  if (end + (hasHash ? 32 : 0) > bytes.length) {
    return false;
  }
  return (
    !hasHash ||
    (await sha256(bytes.slice(start, end))) === toHex(bytes.subarray(end, end + 32))
  );
};

/**
 * Makes sure the file is a merged image (bootloader + partition table + app)
 * built for the connected chip, so a wrong file is rejected before the flash is erased.
 */
export const parseCustomFirmware = async (
  file: File,
  mcu: string
): Promise<CustomFirmware> => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);

  const partitions = readPartitions(view);
  if (partitions.length === 0) {
    throw new CustomFirmwareError(
      "Це не повний образ прошивки. Потрібен файл, назва якого закінчується на -merged.bin: у ньому разом завантажувач, таблиця розділів і програма."
    );
  }

  const app = partitions.find(({ type }) => type === PARTITION_TYPE_APP);
  if (
    !app ||
    app.offset + APP_DESC_OFFSET + 256 > bytes.length ||
    bytes[app.offset] !== IMAGE_MAGIC
  ) {
    throw new CustomFirmwareError(
      "У файлі немає програми для пристрою. Можливо, він завантажився не повністю."
    );
  }

  const chipId = view.getUint16(app.offset + IMAGE_CHIP_ID_OFFSET, true);
  const firmwareMcu = CHIP_IDS[chipId] ?? `невідомий чип (${chipId})`;
  if (firmwareMcu !== mcu) {
    throw new CustomFirmwareError(
      `Прошивка зібрана для іншого чипа: ${firmwareMcu}, а підключено ${mcu}.`
    );
  }

  if (!(await isAppImageIntact(bytes, app.offset))) {
    throw new CustomFirmwareError(
      "Файл прошивки пошкоджений або завантажився не повністю. Завантажте чи зберіть його ще раз."
    );
  }

  const nvs = partitions.find(
    ({ type, subtype }) =>
      type === PARTITION_TYPE_DATA && subtype === PARTITION_SUBTYPE_NVS
  );
  if (!nvs || nvs.offset !== NVS_OFFSET || nvs.size !== NVS_SIZE) {
    throw new CustomFirmwareError(
      "Розділ налаштувань у цій прошивці розташований інакше, ніж у SvitloPulse. WiFi та ключі записати не вийде."
    );
  }

  const descOffset = app.offset + APP_DESC_OFFSET;
  const hasDesc = view.getUint32(descOffset, true) === APP_DESC_MAGIC;
  const data = bytesToString(bytes);

  return {
    fileName: file.name,
    data,
    version: hasDesc ? readCString(bytes, descOffset + 16, 32) : "",
    projectName: hasDesc ? readCString(bytes, descOffset + 48, 32) : "",
    sha256: await sha256(bytes),
    supportsUptime: data.includes(UPTIME_NVS_KEY),
  };
};
