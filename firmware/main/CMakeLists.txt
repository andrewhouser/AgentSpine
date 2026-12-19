if(NOT EXISTS "${CMAKE_CURRENT_LIST_DIR}/secrets.h")
  message(FATAL_ERROR "firmware/main/secrets.h is missing. Copy secrets.example.h to secrets.h and fill it in (see firmware/README.md).")
endif()

idf_component_register(
  SRCS "main.c" "launcher.c" "settings.c" "net.c" "api.c" "audio.c" "ui.c"
  INCLUDE_DIRS "."
  REQUIRES app_update esp_partition esp_wifi esp_event nvs_flash esp_http_client esp-tls mbedtls json esp_timer esp_driver_gpio
)
