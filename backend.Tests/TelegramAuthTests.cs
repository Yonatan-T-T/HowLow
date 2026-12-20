using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using UniqueLow.Api.Data;
using UniqueLow.Api.DTOs;
using UniqueLow.Api.Services;
using Xunit;

namespace UniqueLow.Tests;

public class TelegramAuthTests
{
    private const string BotToken = "123456:TEST-bot-token";
    private static readonly DateTimeOffset Now = new(2026, 12, 20, 12, 0, 0, TimeSpan.Zero);

    private sealed class FixedTimeProvider : TimeProvider
    {
        private readonly DateTimeOffset _now;
        public FixedTimeProvider(DateTimeOffset now) => _now = now;
        public override DateTimeOffset GetUtcNow() => _now;
    }

    private static AppDbContext CreateInMemoryDbContext()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(databaseName: Guid.NewGuid().ToString())
            .Options;
        return new AppDbContext(options);
    }

    private static TelegramInitDataValidator CreateValidator(string botToken = BotToken)
        => new(new TelegramSettings { BotToken = botToken, MaxAuthAgeHours = 24 }, new FixedTimeProvider(Now));

    /// <summary>Builds initData the way Telegram signs it.</summary>
    private static string SignedInitData(long telegramId, DateTimeOffset authDate, string botToken = BotToken)
    {
        var fields = new SortedDictionary<string, string>(StringComparer.Ordinal)
        {
            ["auth_date"] = authDate.ToUnixTimeSeconds().ToString(),
            ["query_id"] = "AAHdF6IQAAAAAN0XohDhrOrc",
            ["user"] = $"{{\"id\":{telegramId},\"first_name\":\"Abebe\",\"username\":\"abebe\",\"language_code\":\"en\"}}"
        };

        var dataCheckString = string.Join('\n', fields.Select(f => $"{f.Key}={f.Value}"));
        var secret = HMACSHA256.HashData(Encoding.UTF8.GetBytes("WebAppData"), Encoding.UTF8.GetBytes(botToken));
        var hash = Convert.ToHexString(HMACSHA256.HashData(secret, Encoding.UTF8.GetBytes(dataCheckString))).ToLowerInvariant();

        return string.Join('&', fields.Select(f => $"{f.Key}={Uri.EscapeDataString(f.Value)}")) + $"&hash={hash}";
    }

    private static async Task<int> RegisterAsync(AuthService authService, string username)
    {
        var result = await authService.RegisterAsync(new RegisterRequestDto
        {
            Username = username,
            Email = $"{username}@example.com",
            Password = "Password123!",
            PhoneNumber = "0911223344"
        });
        Assert.True(result.Success);
        return result.User!.Id;
    }

    [Fact]
    public void Validator_AcceptsDataSignedByTelegram()
    {
        var result = CreateValidator().Validate(SignedInitData(42, Now.AddMinutes(-5)));

        Assert.True(result.IsValid, result.Error);
        Assert.Equal(42, result.User!.Id);
        Assert.Equal("abebe", result.User.Username);
    }

    [Fact]
    public void Validator_RejectsDataSignedWithAnotherBotToken()
    {
        var result = CreateValidator().Validate(SignedInitData(42, Now.AddMinutes(-5), "999:other-token"));
        Assert.False(result.IsValid);
    }

    [Fact]
    public void Validator_RejectsChangedUser()
    {
        var initData = SignedInitData(42, Now.AddMinutes(-5)).Replace("%22id%22%3A42", "%22id%22%3A43");
        Assert.False(CreateValidator().Validate(initData).IsValid);
    }

    [Fact]
    public void Validator_RejectsExpiredData()
    {
        var result = CreateValidator().Validate(SignedInitData(42, Now.AddHours(-25)));
        Assert.False(result.IsValid);
    }

    [Fact]
    public void Validator_IsOffWithoutBotToken()
    {
        var validator = CreateValidator(botToken: "");
        Assert.False(validator.IsConfigured);
        Assert.False(validator.Validate(SignedInitData(42, Now)).IsValid);
    }

    [Fact]
    public async Task SignIn_BeforeLinking_ReportsNotLinked()
    {
        using var context = CreateInMemoryDbContext();
        var authService = new AuthService(context);
        var telegram = new TelegramAuthService(context, authService, CreateValidator());
        await RegisterAsync(authService, "abebe");

        var result = await telegram.SignInAsync(SignedInitData(42, Now));

        Assert.Equal(TelegramAuthStatus.NotLinked, result.Status);
        Assert.False(result.Response.Success);
    }

    [Fact]
    public async Task Link_WithRightPassword_ThenSignInWorks()
    {
        using var context = CreateInMemoryDbContext();
        var authService = new AuthService(context);
        var telegram = new TelegramAuthService(context, authService, CreateValidator());
        var userId = await RegisterAsync(authService, "abebe");

        var link = await telegram.LinkAsync(new TelegramLinkRequestDto
        {
            InitData = SignedInitData(42, Now),
            UsernameOrEmail = "abebe",
            Password = "Password123!"
        });
        Assert.Equal(TelegramAuthStatus.Success, link.Status);
        Assert.Equal(42, (await context.Users.FindAsync(userId))!.TelegramUserId);

        var signIn = await telegram.SignInAsync(SignedInitData(42, Now));
        Assert.Equal(TelegramAuthStatus.Success, signIn.Status);
        Assert.Equal(userId, signIn.Response.User!.Id);
        Assert.False(string.IsNullOrEmpty(signIn.Response.Token));
    }

    [Fact]
    public async Task Link_WithWrongPassword_DoesNotLink()
    {
        using var context = CreateInMemoryDbContext();
        var authService = new AuthService(context);
        var telegram = new TelegramAuthService(context, authService, CreateValidator());
        var userId = await RegisterAsync(authService, "abebe");

        var link = await telegram.LinkAsync(new TelegramLinkRequestDto
        {
            InitData = SignedInitData(42, Now),
            UsernameOrEmail = "abebe",
            Password = "wrong-password"
        });

        Assert.Equal(TelegramAuthStatus.InvalidCredentials, link.Status);
        Assert.Null((await context.Users.FindAsync(userId))!.TelegramUserId);
    }

    [Fact]
    public async Task Link_WithForgedLaunchData_DoesNotLink()
    {
        using var context = CreateInMemoryDbContext();
        var authService = new AuthService(context);
        var telegram = new TelegramAuthService(context, authService, CreateValidator());
        var userId = await RegisterAsync(authService, "abebe");

        var link = await telegram.LinkAsync(new TelegramLinkRequestDto
        {
            InitData = SignedInitData(42, Now, "999:other-token"),
            UsernameOrEmail = "abebe",
            Password = "Password123!"
        });

        Assert.Equal(TelegramAuthStatus.InvalidLaunchData, link.Status);
        Assert.Null((await context.Users.FindAsync(userId))!.TelegramUserId);
    }

    [Fact]
    public async Task Link_MovesTelegramAccountToTheNewlyLinkedUser()
    {
        using var context = CreateInMemoryDbContext();
        var authService = new AuthService(context);
        var telegram = new TelegramAuthService(context, authService, CreateValidator());
        var firstId = await RegisterAsync(authService, "abebe");
        var secondId = await RegisterAsync(authService, "kebede");

        foreach (var username in new[] { "abebe", "kebede" })
        {
            var link = await telegram.LinkAsync(new TelegramLinkRequestDto
            {
                InitData = SignedInitData(42, Now),
                UsernameOrEmail = username,
                Password = "Password123!"
            });
            Assert.Equal(TelegramAuthStatus.Success, link.Status);
        }

        Assert.Null((await context.Users.FindAsync(firstId))!.TelegramUserId);
        Assert.Equal(42, (await context.Users.FindAsync(secondId))!.TelegramUserId);
    }
}
