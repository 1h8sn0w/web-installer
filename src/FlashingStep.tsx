import {
  Alert,
  Box,
  Button,
  Typography,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  ToggleButton,
  ToggleButtonGroup,
} from "@mui/material";
import {
  CheckCircleOutline,
  UsbOutlined,
  WarningAmberOutlined,
} from "@mui/icons-material";
import CircularProgressTextSection from "./components/CircularProgressTextSection";
import IconTextSection from "./components/IconTextSection";
import IconTextButtonSection from "./components/IconTextButtonSection";
import { observer } from "mobx-react-lite";
import {
  CustomFirmware,
  CustomFirmwareError,
  firmwareManager,
  parseCustomFirmware,
} from "./services/FirmwareManager";
import { espFlasher, EspFlasherFlashingStatus } from "./services/EspFlasher";
import { ChangeEvent, useEffect, useState } from "react";
import { stepsController } from "./services/StepsController";

const FlashingStep = observer(
  () => {
    // TODO: add multiple mcu / boards support
    const { chipInfo } = espFlasher;
    const { releases, manifest, getFirmwareFileURL, setActiveRelease } =
      firmwareManager;
    const [selectedRelease, setSelectedRelease] = useState<string>("");
    const chipId = chipInfo?.mcu;
    const board = chipId
      ? Object.values(manifest.supportedChips?.[chipId]?.boards ?? {})[0]
      : undefined;
    const firmwareFile = board?.files[0]?.name ?? "";
    const firmwareFileSha256 = board?.files[0]?.sha256 ?? "";
    // const firmwareFileURL =
    //   chipId && board ? getFirmwareFileURL(chipId, board.boardId) : "";
    const { flashingProgress, flashingStatus, flash, config } = espFlasher;
    const [firmwareFileURL, setFirmwareFileURL] = useState<string>("");
    const [sourceType, setSourceType] = useState<"release" | "custom">("release");
    const [customFirmware, setCustomFirmware] = useState<CustomFirmware | null>(null);
    const [customFirmwareError, setCustomFirmwareError] = useState<string>("");
    // No suitable release (e.g. the releases storage is unreachable), the own file is the only option
    const isCustom = sourceType === "custom" || !board;

    const onFileSelected = async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = ""; // lets the user pick the same file again after a rebuild
      if (!file || !chipId) {
        return;
      }
      setCustomFirmware(null);
      setCustomFirmwareError("");
      try {
        setCustomFirmware(await parseCustomFirmware(file, chipId));
      } catch (e) {
        console.error(e);
        setCustomFirmwareError(
          e instanceof CustomFirmwareError ? e.message : "Не вдалося прочитати файл."
        );
      }
    };

    useEffect(() => {
      if (releases.length > 0 && !selectedRelease) {
        const latest = releases[releases.length - 1];
        setSelectedRelease(latest);
        setActiveRelease(latest);
        if (chipId && board) {
          setFirmwareFileURL(getFirmwareFileURL(latest, chipId, board.boardId));
        }
      }
    }, [board, chipId, getFirmwareFileURL, releases, selectedRelease, setActiveRelease]);

    useEffect(() => {
      const activeStatuses: EspFlasherFlashingStatus[] = ["preparing", "erasing_flash", "flashing_firmware"];
      stepsController.setCanGoNext(flashingStatus == "completed");
      stepsController.setCanGoBack(!activeStatuses.includes(flashingStatus));
      stepsController.setStepCompleted(flashingStatus === "completed");
    }, [flashingStatus]);

    if (!chipId) {
      return (
        <Box
          sx={{
            width: "100%",
            alignItems: "center",
            display: "flex",
            flexDirection: "column",
          }}
        >
          <Box
            sx={{
              width: "60%",
              alignItems: "center",
              display: "flex",
              flexDirection: "column",
              mt: (theme) => theme.spacing(2),
            }}
          >
            <CircularProgressTextSection text="Завантаження інформації про прошивку." />
          </Box>
        </Box>
      );
    }

    return (
      <Box
        sx={{
          width: "100%",
          alignItems: "center",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <Box
          sx={{
            width: "60%",
            alignItems: "center",
            display: "flex",
            flexDirection: "column",
            mt: (theme) => theme.spacing(2),
          }}
        >
          {flashingStatus === "idle" && (
            <IconTextSection Icon={UsbOutlined}>
              <ToggleButtonGroup
                exclusive
                size="small"
                color="primary"
                sx={{ mt: 2, mb: 1 }}
                value={isCustom ? "custom" : "release"}
                onChange={(_, value) => value && setSourceType(value)}
              >
                <ToggleButton value="release" disabled={!board}>
                  Офіційний реліз
                </ToggleButton>
                <ToggleButton value="custom">Свій файл</ToggleButton>
              </ToggleButtonGroup>
              {isCustom ? (
                <>
                  <Button component="label" variant="outlined" sx={{ mt: 1, mb: 1 }}>
                    {customFirmware ? "Обрати інший файл" : "Обрати файл .bin"}
                    <input type="file" accept=".bin" hidden onChange={onFileSelected} />
                  </Button>
                  {customFirmwareError && (
                    <Alert severity="error" sx={{ mt: 1 }}>
                      {customFirmwareError}
                    </Alert>
                  )}
                  {customFirmware && (
                    <>
                      <Typography>Файл: {customFirmware.fileName}</Typography>
                      <Typography>
                        {[customFirmware.projectName, customFirmware.version]
                          .filter(Boolean)
                          .join(" ") || "Версія невідома"}
                        , {chipId}
                      </Typography>
                      <Typography
                        sx={{ mt: 2, mb: 1, fontSize: 12, wordBreak: "break-all" }}
                      >
                        SHA256: {customFirmware.sha256}
                      </Typography>
                    </>
                  )}
                </>
              ) : (
                <>
                  <FormControl sx={{ mt: 2, mb: 1, minWidth: 240 }} size="small">
                    <InputLabel id="firmware-release-label">
                      Версія ПЗ
                    </InputLabel>
                    <Select
                      labelId="firmware-release-label"
                      label="Версія ПЗ"
                      value={selectedRelease}
                      onChange={async (event) => {
                        const release = event.target.value as string;
                        setSelectedRelease(release);
                        await setActiveRelease(release);
                        if (chipId && board) {
                          setFirmwareFileURL(getFirmwareFileURL(release, chipId, board.boardId));
                        }
                      }}
                    >
                      {[...releases].reverse().map((release) => (
                        <MenuItem key={release} value={release}>
                          {release}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                  <Typography>
                    Файл:{" "}
                    <a target="_blank" href={firmwareFileURL}>
                      {firmwareFile}
                    </a>
                  </Typography>
                  <Typography sx={{ mt: 2, mb: 1, fontSize: 12 }}>
                    SHA256: {firmwareFileSha256}
                  </Typography>
                </>
              )}
              {config?.uptimeKey &&
                (!isCustom || (customFirmware && !customFirmware.supportsUptime)) && (
                  <Alert severity="warning" sx={{ mt: 1 }}>
                    Ви вказали ключ Uptime Kuma, але{" "}
                    {isCustom ? "ця прошивка" : "офіційна прошивка"} його не
                    використовує. Пінг ітиме лише на Світлобот.
                  </Alert>
                )}
              <Typography sx={{ mt: 2, mb: 1 }}>
                Для завантаження програмного забезпечення та налаштувань на
                пристрій Svitlo Pulse натисніть кнопку "Розпочати". Не
                відключайте пристрій від ПК протягом цього процесу.
              </Typography>
              <Button
                variant="outlined"
                sx={{ mt: 2, mb: 2 }}
                onClick={() => {
                  if (isCustom) {
                    if (customFirmware) {
                      flash({ type: "custom", firmware: customFirmware });
                    }
                  } else {
                    flash({
                      type: "release",
                      release: selectedRelease,
                      file: board.files[0],
                    });
                  }
                }}
                disabled={isCustom ? !customFirmware : !selectedRelease}
                autoFocus
              >
                Розпочати
              </Button>
            </IconTextSection>
          )}
          {flashingStatus === "preparing" && (
            <CircularProgressTextSection text="Підготовка до завантаження програмного забезпечення." />
          )}
          {flashingStatus === "erasing_flash" && (
            <CircularProgressTextSection text="Очистка флеш пам'яті пристрою. Це може зайняти деякий час. Не відключайте пристрій від ПК." />
          )}
          {flashingStatus === "flashing_firmware" && (
            <CircularProgressTextSection
              text="Завантаження програмного забезпечення на пристрій. Це може зайняти деякий час. Не відключайте пристрій від ПК."
              value={flashingProgress}
            />
          )}
          {flashingStatus === "completed" && (
            <IconTextSection
              Icon={CheckCircleOutline}
              IconProps={{ color: "success" }}
              text="Програмне забезпечення успішно завантажено на пристрій! SvitloPulse готовий до роботи."
            />
          )}
          {["error_flashing_firmware", "error_other"].includes(
            flashingStatus
          ) && (
            <IconTextButtonSection
              Icon={WarningAmberOutlined}
              text='Не вдалося завантаження програмне забезпечення на пристрій. Натисніть кнопку "Повідомити про помилку", щоб отримати допомогу.'
              buttonText="Повідомити про помилку"
              onClick={() => {
                window.open("https://github.com/SvitloPulse/esp32-firmware/issues/new", "_blank");
              }}
            />
          )}
        </Box>
      </Box>
    );
  }
);

export default FlashingStep;
