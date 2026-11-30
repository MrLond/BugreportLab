import asyncio
from urllib.request import getproxies, proxy_bypass

from aiogram import Bot, Dispatcher, Router
from aiogram.client.session.aiohttp import AiohttpSession
from aiogram.filters import Command, CommandStart
from aiogram.types import (
    BotCommand,
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    MenuButtonWebApp,
    Message,
    WebAppInfo,
)

from .config import settings

router = Router()


def keyboard(english):
    return InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(
                    text="Open BugReport Lab" if english else "Открыть BugReport Lab",
                    web_app=WebAppInfo(url=settings().app_url),
                ),
            ]
        ]
    )


def in_english(message):
    return (
        message.from_user
        and (message.from_user.language_code or "").split("-")[0] == "en"
    )


@router.message(CommandStart())
async def start(message: Message):
    english = in_english(message)
    await message.answer(
        "Welcome to BugReport Lab. Open the app to write and review bug reports."
        if english
        else "Добро пожаловать в BugReport Lab. Откройте приложение, чтобы создавать и проверять баг-репорты.",
        reply_markup=keyboard(english),
    )


@router.message(Command("app"))
async def open_app(message: Message):
    english = in_english(message)
    await message.answer(
        "Open the training app below."
        if english
        else "Откройте приложение для практики.",
        reply_markup=keyboard(english),
    )


@router.message(Command("help"))
async def help_message(message: Message):
    english = in_english(message)
    await message.answer(
        "Use /app to launch. Write a report, request AI feedback, then compare your revisions in version history."
        if english
        else "Откройте приложение командой /app. Создайте отчёт, запросите оценку ИИ и сравните правки в истории версий.",
        reply_markup=keyboard(english),
    )


def telegram_session():
    proxy = None if proxy_bypass("api.telegram.org") else getproxies().get("https")
    return AiohttpSession(proxy=proxy)


async def main():
    config = settings()
    if not config.telegram_bot_token or not config.app_url.startswith("https://"):
        raise SystemExit(
            "Set TELEGRAM_BOT_TOKEN and a public HTTPS APP_URL before starting the bot."
        )
    async with Bot(config.telegram_bot_token, session=telegram_session()) as bot:
        commands = [("start", "Start"), ("app", "Open BugReport Lab"), ("help", "Help")]
        await bot.set_my_commands(
            [
                BotCommand(command=command, description=label)
                for command, label in commands
            ]
        )
        await bot.set_my_commands(
            [
                BotCommand(command="start", description="Начать"),
                BotCommand(command="app", description="Открыть BugReport Lab"),
                BotCommand(command="help", description="Справка"),
            ],
            language_code="ru",
        )
        await bot.set_chat_menu_button(
            menu_button=MenuButtonWebApp(
                text="BugReport Lab",
                web_app=WebAppInfo(url=config.app_url),
            )
        )
        dispatcher = Dispatcher()
        dispatcher.include_router(router)
        await dispatcher.start_polling(bot)


if __name__ == "__main__":
    asyncio.run(main())
