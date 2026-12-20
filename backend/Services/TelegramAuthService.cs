using Microsoft.EntityFrameworkCore;
using UniqueLow.Api.Data;
using UniqueLow.Api.DTOs;

namespace UniqueLow.Api.Services;

public enum TelegramAuthStatus
{
    Success,
    NotConfigured,
    InvalidLaunchData,
    NotLinked,
    InvalidCredentials
}

public sealed record TelegramAuthResult(TelegramAuthStatus Status, AuthResponseDto Response);

public interface ITelegramAuthService
{
    /// <summary>Signs in the account linked to the Telegram user in <paramref name="initData"/>.</summary>
    Task<TelegramAuthResult> SignInAsync(string? initData);

    /// <summary>Checks the account's password, then links it to the Telegram user so later visits sign in by themselves.</summary>
    Task<TelegramAuthResult> LinkAsync(TelegramLinkRequestDto dto);
}

/// <summary>
/// Telegram Mini App sign-in. Accounts are never created from Telegram alone: a visitor signs in (or
/// signs up) once with their normal account inside Telegram, which links it. Payments need a real
/// email and phone number, so a Telegram-only account would not be able to top up.
/// </summary>
public class TelegramAuthService : ITelegramAuthService
{
    private readonly AppDbContext _context;
    private readonly IAuthService _authService;
    private readonly TelegramInitDataValidator _validator;

    public TelegramAuthService(AppDbContext context, IAuthService authService, TelegramInitDataValidator validator)
    {
        _context = context;
        _authService = authService;
        _validator = validator;
    }

    public async Task<TelegramAuthResult> SignInAsync(string? initData)
    {
        if (!_validator.IsConfigured)
            return Fail(TelegramAuthStatus.NotConfigured, "Telegram sign-in is not configured on the server.");

        var launch = _validator.Validate(initData);
        if (!launch.IsValid || launch.User == null)
            return Fail(TelegramAuthStatus.InvalidLaunchData, launch.Error ?? "Invalid Telegram launch data.");

        var telegramId = launch.User.Id;
        var user = await _context.Users.FirstOrDefaultAsync(u => u.TelegramUserId == telegramId);
        if (user == null)
            return Fail(TelegramAuthStatus.NotLinked, "This Telegram account is not linked yet. Sign in once to link it.");

        return new TelegramAuthResult(TelegramAuthStatus.Success, new AuthResponseDto
        {
            Success = true,
            Message = $"Welcome back, {user.Username}!",
            Token = PasswordHasher.GenerateAuthToken(user.Id, user.Role, user.Username),
            User = new UserDto
            {
                Id = user.Id,
                Username = user.Username,
                Email = user.Email,
                PhoneNumber = user.PhoneNumber,
                Balance = user.Balance,
                Role = user.Role
            }
        });
    }

    public async Task<TelegramAuthResult> LinkAsync(TelegramLinkRequestDto dto)
    {
        if (!_validator.IsConfigured)
            return Fail(TelegramAuthStatus.NotConfigured, "Telegram sign-in is not configured on the server.");

        var launch = _validator.Validate(dto.InitData);
        if (!launch.IsValid || launch.User == null)
            return Fail(TelegramAuthStatus.InvalidLaunchData, launch.Error ?? "Invalid Telegram launch data.");

        // Same password check as the normal sign-in.
        var login = await _authService.LoginAsync(new LoginRequestDto
        {
            UsernameOrEmail = dto.UsernameOrEmail,
            Password = dto.Password
        });
        if (!login.Success || login.User == null)
            return new TelegramAuthResult(TelegramAuthStatus.InvalidCredentials, login);

        var telegramId = launch.User.Id;
        var userId = login.User.Id;

        // One Telegram account opens one site account: move the link if it pointed elsewhere.
        var previouslyLinked = await _context.Users
            .Where(u => u.TelegramUserId == telegramId && u.Id != userId)
            .ToListAsync();
        foreach (var other in previouslyLinked)
            other.TelegramUserId = null;

        var user = await _context.Users.FirstAsync(u => u.Id == userId);
        user.TelegramUserId = telegramId;
        await _context.SaveChangesAsync();

        login.Message = $"Welcome, {user.Username}! Telegram will sign you in automatically next time.";
        return new TelegramAuthResult(TelegramAuthStatus.Success, login);
    }

    private static TelegramAuthResult Fail(TelegramAuthStatus status, string message)
        => new(status, new AuthResponseDto { Success = false, Message = message });
}
